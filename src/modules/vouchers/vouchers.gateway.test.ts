import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { IncomingMessage } from 'http';
import type { WebSocket } from 'ws';
import { VouchersGateway } from './vouchers.gateway';

/**
 * Gateway de vouchers: suscripción por token de enlace (nunca por id de
 * reserva) y push `voucher.listo` sólo a los sockets de esa reserva.
 */

interface Manejadores {
  [evento: string]: (() => void)[];
}

interface SocketFake extends WebSocket {
  enviados: string[];
  cerradoCon: { codigo: number; motivo: string } | null;
  manejadores: Manejadores;
  disparar(evento: string): void;
}

function nuevoSocket(): SocketFake {
  const manejadores: Manejadores = {};
  return {
    readyState: 1,
    OPEN: 1,
    enviados: [],
    cerradoCon: null,
    manejadores,
    disparar(this: SocketFake, evento: string) {
      for (const cb of manejadores[evento] ?? []) cb();
    },
    on(this: SocketFake, evento: string, cb: () => void) {
      (manejadores[evento] ??= []).push(cb);
    },
    send(this: SocketFake, dato: unknown) {
      this.enviados.push(String(dato));
    },
    close(this: SocketFake, codigo: number, motivo: string) {
      this.cerradoCon = { codigo, motivo };
    },
  } as unknown as SocketFake;
}

function pedido(url: string): IncomingMessage {
  return { url } as IncomingMessage;
}

type ConSuscribir = {
  suscribir(ws: WebSocket, req: IncomingMessage): Promise<void>;
};

/** `suscribir` es privado: se alcanza por cast (como hojasCocina en desayunos). */
function suscribir(gateway: VouchersGateway, ws: SocketFake, req: IncomingMessage): Promise<void> {
  return (gateway as unknown as ConSuscribir).suscribir(ws as unknown as WebSocket, req);
}

function gatewayConReserva(id: string): VouchersGateway {
  const stateMachine = {
    async resolverPorToken(token: string) {
      if (token === 'token-valido') return { reserva: { id } };
      throw new Error('ENLACE_INVALIDO');
    },
  };
  return new VouchersGateway({} as never, stateMachine as never);
}

describe('VouchersGateway · suscripción y push', () => {
  it('un token válido suscribe el socket y recibe voucher.listo', async () => {
    const gateway = gatewayConReserva('res-1');
    const cliente = nuevoSocket();
    await suscribir(gateway, cliente, pedido('/ws/vouchers?token=token-valido'));

    assert.equal(cliente.cerradoCon, null);
    gateway.avisarListo('res-1', { voucher_id: 'v-9', version: 2 });

    assert.deepEqual(
      cliente.enviados.map((m) => JSON.parse(m)),
      [{ tipo: 'voucher.listo', voucher_id: 'v-9', version: 2 }],
    );
  });

  it('un token inválido cierra el socket y no recibe avisos', async () => {
    const gateway = gatewayConReserva('res-1');
    const cliente = nuevoSocket();
    await suscribir(gateway, cliente, pedido('/ws/vouchers?token=malo'));

    assert.deepEqual(cliente.cerradoCon, { codigo: 4003, motivo: 'Enlace invalido' });
    gateway.avisarListo('res-1', { voucher_id: 'v-9' });
    assert.deepEqual(cliente.enviados, []);
  });

  it('sin token en la query el socket se cierra con 4001', async () => {
    const gateway = gatewayConReserva('res-1');
    const cliente = nuevoSocket();
    await suscribir(gateway, cliente, pedido('/ws/vouchers'));

    assert.deepEqual(cliente.cerradoCon, { codigo: 4001, motivo: 'Token requerido' });
  });

  it('el aviso llega sólo a los sockets de esa reserva', async () => {
    const gateway = gatewayConReserva('res-1');
    const deRes1 = nuevoSocket();
    const deRes1Bis = nuevoSocket();
    await suscribir(gateway, deRes1, pedido('/ws/vouchers?token=token-valido'));
    await suscribir(gateway, deRes1Bis, pedido('/ws/vouchers?token=token-valido'));

    gateway.avisarListo('res-1', { voucher_id: 'v-1' });

    assert.equal(deRes1.enviados.length, 1);
    assert.equal(deRes1Bis.enviados.length, 1);
  });

  it('al desconectarse un socket deja de recibir avisos', async () => {
    const gateway = gatewayConReserva('res-1');
    const cliente = nuevoSocket();
    await suscribir(gateway, cliente, pedido('/ws/vouchers?token=token-valido'));

    cliente.disparar('close');
    gateway.avisarListo('res-1', { voucher_id: 'v-1' });

    assert.deepEqual(cliente.enviados, []);
  });

  it('con el último socket desconectado la reserva queda limpia', async () => {
    const gateway = gatewayConReserva('res-1');
    const cliente = nuevoSocket();
    await suscribir(gateway, cliente, pedido('/ws/vouchers?token=token-valido'));

    cliente.disparar('close');
    // Un socket nuevo de la misma reserva vuelve a recibir avisos.
    const siguiente = nuevoSocket();
    await suscribir(gateway, siguiente, pedido('/ws/vouchers?token=token-valido'));
    gateway.avisarListo('res-1', { voucher_id: 'v-2' });

    assert.equal(siguiente.enviados.length, 1);
  });
});
