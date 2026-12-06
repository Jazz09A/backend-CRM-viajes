import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage, Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { desmontarWsPorRuta, montarWsPorRuta } from '../../common/ws.util';
import { ReservaStateMachine } from '../reservas/reserva-state-machine';

const RUTA_WS = '/api/v1/ws/vouchers';

/**
 * WebSocket de vouchers públicos: avisa al cliente, **sin recargar la
 * pantalla**, cuando el PDF de su reserva termina de generarse.
 *
 * - Se monta manualmente sobre el servidor HTTP de Fastify en
 *   `/api/v1/ws/vouchers` (dispatcher compartido de `ws.util`).
 * - El cliente conecta con `?token=<enlace>`; el token se valida contra
 *   `enlace_reserva` con el mismo resolver del REST público (spec 7: nunca
 *   se exponen IDs de reserva).
 * - Cuando el worker termina el voucher, `VouchersService.procesarVoucher`
 *   emite `voucher.listo` a los sockets de esa reserva.
 * - El frontend mantiene el polling como respaldo: si el WebSocket no está
 *   disponible, el flujo no se rompe.
 */
@Injectable()
export class VouchersGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VouchersGateway.name);
  private wss?: WebSocketServer;
  /** reserva_id → sockets conectados con un enlace de esa reserva. */
  private readonly porReserva = new Map<string, Set<WebSocket>>();

  constructor(
    private readonly http: HttpAdapterHost,
    private readonly stateMachine: ReservaStateMachine,
  ) {}

  onModuleInit() {
    // FastifyAdapter.getHttpServer() devuelve la instancia de Fastify;
    // el servidor HTTP crudo está en `.server`.
    const adaptador = this.http.httpAdapter?.getHttpServer() as unknown;
    const httpServer =
      (adaptador as { server?: HttpServer }).server ?? (adaptador as HttpServer);
    if (typeof (httpServer as HttpServer).on !== 'function') {
      this.logger.warn('No se pudo montar el gateway WS de vouchers: servidor HTTP no disponible');
      return;
    }

    this.wss = montarWsPorRuta(httpServer, RUTA_WS);
    this.wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      void this.suscribir(ws, req);
    });
    this.logger.log(`WebSocket de vouchers escuchando en ${RUTA_WS}`);
  }

  onModuleDestroy() {
    for (const grupo of this.porReserva.values()) {
      for (const ws of grupo) ws.close();
    }
    this.porReserva.clear();
    desmontarWsPorRuta(RUTA_WS);
  }

  /** Avisa a los sockets de la reserva que su voucher quedó listo. */
  avisarListo(reservaId: string, payload: Record<string, unknown>) {
    const grupo = this.porReserva.get(reservaId);
    if (!grupo || grupo.size === 0) return;
    const mensaje = JSON.stringify({ tipo: 'voucher.listo', ...payload });
    for (const cliente of grupo) {
      if (cliente.readyState === WebSocket.OPEN) cliente.send(mensaje);
    }
    this.logger.log(
      `Voucher listo notificado a ${grupo.size} socket(s) de la reserva ${reservaId}`,
    );
  }

  /** Valida el enlace del socket y lo agrupa bajo su reserva. */
  private async suscribir(ws: WebSocket, req: IncomingMessage) {
    try {
      const token = new URL(req.url ?? '/', 'http://localhost').searchParams.get('token') ?? '';
      if (!token) {
        ws.close(4001, 'Token requerido');
        return;
      }
      const { reserva } = await this.stateMachine.resolverPorToken(token);
      const grupo = this.porReserva.get(reserva.id) ?? new Set<WebSocket>();
      grupo.add(ws);
      this.porReserva.set(reserva.id, grupo);
      const quitar = () => {
        const restante = this.porReserva.get(reserva.id);
        if (!restante) return;
        restante.delete(ws);
        if (restante.size === 0) this.porReserva.delete(reserva.id);
      };
      ws.on('close', quitar);
      ws.on('error', quitar);
      this.logger.debug(`Socket suscrito a la reserva ${reserva.id}`);
    } catch {
      // Token inválido o vencido: el REST público ya da el mensaje justo.
      ws.close(4003, 'Enlace invalido');
    }
  }
}
