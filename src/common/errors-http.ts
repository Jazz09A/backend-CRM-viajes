import { HttpException, HttpStatus } from '@nestjs/common';
import { DomainError, type DetalleError } from './errors';

export type { DetalleError };

/**
 * Excepción HTTP con el body RFC 7807 adaptado (spec 3.1): capa de
 * presentación para lanzar errores tipados desde controllers/guards.
 */
export class ApiHttpException extends HttpException {
  readonly codigo: string;
  readonly tipo: string;
  readonly detalles?: DetalleError[];
  readonly data?: Record<string, unknown>;

  constructor(
    httpStatus: HttpStatus,
    codigo: string,
    mensaje: string,
    detalles?: DetalleError[],
    tipo?: string,
    data?: Record<string, unknown>,
  ) {
    super(
      {
        tipo: tipo ?? `https://agencia-viajes.local/errores/${codigo}`,
        codigo,
        mensaje,
        ...(detalles?.length ? { detalles } : {}),
        ...(data ? { data } : {}),
      },
      httpStatus,
    );
    this.codigo = codigo;
    this.tipo = tipo ?? `https://agencia-viajes.local/errores/${codigo}`;
    this.detalles = detalles;
    this.data = data;
  }

  /** Traducción en el borde: el dominio lanza DomainError, aquí se vuelve HTTP. */
  static desdeDomainError(e: DomainError): ApiHttpException {
    return new ApiHttpException(e.status, e.codigo, e.message, e.detalles, e.tipo, e.data);
  }

  static noAutenticado(mensaje = 'Debes iniciar sesión') {
    return new ApiHttpException(HttpStatus.UNAUTHORIZED, 'NO_AUTENTICADO', mensaje);
  }

  static sinPermiso(permiso?: string) {
    return new ApiHttpException(
      HttpStatus.FORBIDDEN,
      'SIN_PERMISO',
      permiso ? `No tienes permiso para ${permiso}` : 'No tienes permiso para esta acción',
    );
  }

  static noEncontrado(que = 'Recurso') {
    return new ApiHttpException(HttpStatus.NOT_FOUND, 'NO_ENCONTRADO', `${que} no encontrado`);
  }

  static validacion(mensaje: string, detalles?: DetalleError[]) {
    return new ApiHttpException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDACION', mensaje, detalles);
  }

  static transicionInvalida(mensaje: string) {
    return new ApiHttpException(HttpStatus.CONFLICT, 'TRANSICION_INVALIDA', mensaje);
  }

  static versionDesactualizada() {
    return new ApiHttpException(
      HttpStatus.CONFLICT,
      'VERSION_DESACTUALIZADA',
      'El recurso fue modificado por otra sesión. Recarga e intenta de nuevo.',
    );
  }

  /** El alta inicial (onboarding) ya se completó: no se admite otro admin inicial. */
  static setupYaCompletado() {
    return new ApiHttpException(
      HttpStatus.CONFLICT,
      'SETUP_YA_COMPLETADO',
      'La configuración inicial ya fue completada. Entra con tu cuenta de administrador.',
    );
  }

  static demasiadasSolicitudes(
    mensaje = 'Demasiados intentos. Espera un momento antes de volver a intentarlo.',
    retryAfterSegundos?: number,
  ) {
    return new ApiHttpException(
      HttpStatus.TOO_MANY_REQUESTS,
      'DEMASIADAS_SOLICITUDES',
      mensaje,
      undefined,
      undefined,
      retryAfterSegundos ? { retry_after: retryAfterSegundos } : undefined,
    );
  }

  static enlaceInvalido(whatsapp?: string) {
    return new ApiHttpException(
      HttpStatus.NOT_FOUND,
      'ENLACE_INVALIDO',
      'Este enlace no es válido o fue revocado',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }

  static enlaceVencido(whatsapp?: string) {
    return new ApiHttpException(
      HttpStatus.GONE,
      'ENLACE_VENCIDO',
      whatsapp
        ? `Este enlace venció. Contacta a la agencia por WhatsApp: ${whatsapp}`
        : 'Este enlace venció. Contacta a la agencia para obtener uno nuevo.',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }

  /**
   * La reserva venció por inactividad, pero el enlace sigue siendo válido.
   * Se distingue de `ENLACE_VENCIDO` para que el cliente vea el estado real.
   */
  static reservaExpirada(whatsapp?: string) {
    return new ApiHttpException(
      HttpStatus.GONE,
      'RESERVA_EXPIRADA',
      whatsapp
        ? `El tiempo para completar esta reserva terminó. Escríbenos por WhatsApp: ${whatsapp}`
        : 'El tiempo para completar esta reserva terminó. Escríbenos para ayudarte.',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }
}

/** Alias de transición (CA-102): los consumidores migran a DomainError o ApiHttpException. */
export { ApiHttpException as ApiError };
