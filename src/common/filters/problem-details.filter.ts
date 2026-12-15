import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Optional,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';
import { DomainError } from '../errors';
import { ApiHttpException } from '../errors-http';
import { APP_LOG, type AuditoriaPort } from '../auditoria.port';

interface ProblemBody {
  tipo: string;
  codigo: string;
  mensaje: string;
  detalles?: unknown;
  request_id?: string;
}

/** Renderiza todos los errores con el formato RFC 7807 adaptado (spec 3.1). */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  constructor(@Optional() @Inject(APP_LOG) private readonly logs?: AuditoriaPort) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest & { requestId?: string }>();

    // Borde HTTP: los errores de dominio puros se traducen aquí (ADR-002).
    if (exception instanceof DomainError) {
      exception = ApiHttpException.desdeDomainError(exception);
    }

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ProblemBody;

    if (exception instanceof ApiHttpException) {
      status = exception.getStatus();
      const res = exception.getResponse() as ProblemBody;
      body = { ...res, request_id: request.requestId };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'object' && res !== null && 'codigo' in res) {
        body = { ...(res as ProblemBody), request_id: request.requestId };
      } else {
        const message =
          typeof res === 'string' ? res : ((res as { message?: string | string[] }).message ?? exception.message);
        body = {
          tipo: `https://agencia-viajes.local/errores/ERROR`,
          codigo: this.codigoPorStatus(status),
          mensaje: Array.isArray(message) ? message.join(', ') : String(message),
          request_id: request.requestId,
        };
      }
    } else {
      const err = exception as Error & { code?: string; driverError?: { code?: string } };
      // Postgres 22P02 (`invalid input syntax for type uuid`): un id de ruta
      // malformado (p. ej. basura de un crawler o un id legado numérico) no
      // puede corresponder a ningún recurso → 404, no 500.
      if (err?.code === '22P02' || err?.driverError?.code === '22P02') {
        status = HttpStatus.NOT_FOUND;
        body = {
          tipo: 'https://agencia-viajes.local/errores/NO_ENCONTRADO',
          codigo: 'NO_ENCONTRADO',
          mensaje: 'No encontrado',
          request_id: request.requestId,
        };
        void reply.status(status).send(body);
        return;
      }
      this.logger.error(`Error no controlado: ${err?.message}`, err?.stack);
      body = {
        tipo: 'https://agencia-viajes.local/errores/ERROR_INTERNO',
        codigo: 'ERROR_INTERNO',
        mensaje: 'Ocurrió un error inesperado. Intenta de nuevo.',
        request_id: request.requestId,
      };
    }

    if (status >= 500) {
      this.logger.error(`HTTP ${status} ${request.method} ${request.url}`, (exception as Error)?.stack);
    }

    this.persistirLog(request, status, body, exception);

    void reply.status(status).send(body);
  }

  /**
   * Log interno (app_log) para monitoreo: errores 5xx completos y warnings
   * de conflictos/rate-limit. La URL se guarda sin query string para no
   * filtrar tokens ni datos que viajen en parámetros.
   */
  private persistirLog(
    request: FastifyRequest & { requestId?: string },
    status: number,
    body: ProblemBody,
    exception: unknown,
  ) {
    if (!this.logs) return;
    const esError = status >= 500;
    if (!esError && status !== 409 && status !== 429) return;
    const err = exception as Error | undefined;
    void this.logs.registrar({
      nivel: esError ? 'error' : 'warn',
      status_code: status,
      codigo: body.codigo,
      mensaje: esError ? (err?.message ?? body.mensaje) : body.mensaje,
      stack: esError ? (err?.stack ?? null) : null,
      request_id: request.requestId ?? null,
      metodo: request.method ?? null,
      ruta: request.url?.split('?')[0] ?? null,
      usuario_id: request.user?.id ?? null,
      ip: request.ip ?? null,
    });
  }

  private codigoPorStatus(status: number): string {
    switch (status) {
      case 400:
        return 'JSON_INVALIDO';
      case 401:
        return 'NO_AUTENTICADO';
      case 403:
        return 'SIN_PERMISO';
      case 404:
        return 'NO_ENCONTRADO';
      case 409:
        return 'CONFLICTO';
      case 410:
        return 'ENLACE_VENCIDO';
      case 413:
        return 'ARCHIVO_GRANDE';
      case 415:
        return 'ARCHIVO_TIPO_INVALIDO';
      case 422:
        return 'VALIDACION';
      case 429:
        return 'DEMASIADAS_SOLICITUDES';
      default:
        return 'ERROR_INTERNO';
    }
  }
}
