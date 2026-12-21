import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import type { Reserva } from '../../../database/entities';
import { MotorTransiciones } from './motor-transiciones';
import { hashToken, nuevoTokenEnlace } from '../../../common/crypto.util';
import {
  AHORA,
  ConfigFake,
  CuposFake,
  OutboxFake,
  RepoFake,
  UnidadTrabajoFake,
} from './testing/fakes';

const armar = () => {
  const repo = new RepoFake();
  const cupos = new CuposFake();
  const config = new ConfigFake();
  const outbox = new OutboxFake();
  const reloj = new RelojFijo(AHORA);
  const unidad = new UnidadTrabajoFake(repo);
  const motor = new MotorTransiciones(unidad, repo, cupos, config, outbox, reloj);
  return { repo, cupos, config, outbox, reloj, unidad, motor };
};

const reserva = (parcial: Partial<Reserva> = {}): Reserva =>
  ({
    id: 'r-1',
    estado: 'enlace_creado',
    estado_pago: 'sin_pago',
    cupo_estado: 'ninguno',
    cupo_pasajeros: 0,
    cupo_opciones: [],
    version: 1,
    fecha_tour_id: 'ft-1',
    ...parcial,
  }) as Reserva;

describe('MotorTransiciones', () => {
  it('iniciar_registro retiene el cupo y abre el paso titular', async () => {
    const { repo, cupos, motor, unidad } = armar();
    repo.reservas.set('r-1', reserva());

    const r = await motor.transicionar('r-1', 'iniciar_registro', { tipo: 'cliente' });

    assert.equal(r.estado, 'en_registro');
    assert.equal(r.cupo_estado, 'retenido');
    assert.equal(r.cupo_pasajeros, 1);
    assert.equal(r.paso_registro, 'titular');
    assert.deepEqual(cupos.retenciones, [{ fechaId: 'ft-1', n: 1 }]);
    assert.equal(unidad.tx.historial[0].evento, 'iniciar_registro');
  });

  it('confirmar_resumen ajusta el hold y publica el evento de resumen', async () => {
    const { repo, cupos, outbox, motor } = armar();
    repo.reservas.set('r-1', reserva({ estado: 'en_registro', cupo_estado: 'retenido', cupo_pasajeros: 1 }));

    const r = await motor.transicionar('r-1', 'confirmar_resumen', { tipo: 'cliente' }, {
      datos: { cupo_pasajeros: 3 },
    });

    assert.equal(r.estado, 'pendiente_firma');
    assert.equal(r.cupo_pasajeros, 3);
    assert.deepEqual(cupos.retenciones, [{ fechaId: 'ft-1', n: 2 }]);
    assert.deepEqual(outbox.eventos.map((e) => e.tipo), ['reserva.resumen_confirmado']);
  });

  it('confirmar_resumen sin cupo lanza SIN_CUPO y revierte', async () => {
    const { repo, cupos, motor } = armar();
    repo.reservas.set('r-1', reserva({ estado: 'en_registro' }));
    cupos.retener = () => Promise.resolve(false);

    await assert.rejects(
      motor.transicionar('r-1', 'confirmar_resumen', { tipo: 'cliente' }, {}),
      (e) => e instanceof DomainError && e.detalles?.[0]?.codigo === 'SIN_CUPO',
    );
  });

  it('firmar convierte hold en venta, asigna código, voucher y eventos', async () => {
    const { repo, outbox, motor, unidad } = armar();
    repo.reservas.set('r-1', reserva({ estado: 'pendiente_firma', cupo_estado: 'retenido', cupo_pasajeros: 2 }));

    const r = await motor.transicionar('r-1', 'firmar', { tipo: 'cliente' });

    assert.equal(r.estado, 'confirmada');
    assert.equal(r.cupo_estado, 'vendido');
    assert.ok(r.codigo);
    assert.match(r.codigo, /^VJ-2026-\d{5}$/);
    assert.ok(r.verif_token);
    assert.equal(unidad.tx.vouchersCreados.length, 1);
    assert.deepEqual(
      outbox.eventos.map((e) => e.tipo),
      ['reserva.firmada', 'voucher.generar', 'reserva.confirmada'],
    );
  });

  it('cancelar libera cupos, revoca enlaces e invalida vouchers', async () => {
    const { repo, cupos, outbox, motor, unidad } = armar();
    repo.reservas.set('r-1', reserva({ estado: 'confirmada', cupo_estado: 'vendido', cupo_pasajeros: 2 }));

    const liberaciones: unknown[] = [];
    cupos.liberar = (...args: unknown[]) => {
      liberaciones.push(args);
      return Promise.resolve();
    };

    const r = await motor.transicionar('r-1', 'cancelar', { tipo: 'usuario', id: 'u-1' }, {
      motivo: 'duplicada',
      datos: { origen: 'agencia' },
    });

    assert.equal(r.estado, 'cancelada');
    assert.equal(r.cupo_estado, 'liberado');
    assert.equal(r.cancelacion_origen, 'agencia');
    assert.equal(r.cancelacion_motivo, 'duplicada');
    assert.equal(liberaciones.length, 1);
    assert.deepEqual(unidad.tx.enlacesRevocados.length, 1);
    assert.deepEqual(unidad.tx.vouchersInvalidados, ['r-1']);
    assert.deepEqual(outbox.eventos.map((e) => e.tipo), ['reserva.cancelada']);
  });

  it('reabrir_edicion invalida la firma vigente y vuelve al paso titular', async () => {
    const { repo, motor, unidad } = armar();
    repo.reservas.set('r-1', reserva({ estado: 'pendiente_firma', resumen_confirmado_en: AHORA }));

    const r = await motor.transicionar('r-1', 'reabrir_edicion', { tipo: 'cliente' });

    assert.equal(r.estado, 'en_registro');
    assert.equal(r.paso_registro, 'titular');
    assert.equal(r.resumen_confirmado_en, null);
    assert.deepEqual(unidad.tx.firmasInvalidadas, [
      { reservaId: 'r-1', en: AHORA, motivo: 'edicion_material' },
    ]);
  });

  it('rechaza transición no permitida y reserva inexistente', async () => {
    const { repo, motor } = armar();
    repo.reservas.set('r-1', reserva({ estado: 'completada' }));

    await assert.rejects(
      motor.transicionar('r-1', 'cancelar', { tipo: 'usuario', id: 'u-1' }),
      (e) => e instanceof DomainError && e.codigo === 'TRANSICION_INVALIDA',
    );
    await assert.rejects(
      motor.transicionar('inexistente', 'iniciar_registro', { tipo: 'cliente' }),
      (e) => e instanceof DomainError && e.codigo === 'NO_ENCONTRADO',
    );
    await assert.rejects(
      motor.transicionar('r-1', 'evento_raro' as never, { tipo: 'cliente' }),
      (e) => e instanceof DomainError && e.codigo === 'TRANSICION_INVALIDA',
    );
  });

  it('crearEnlace genera token y enlace vigente', async () => {
    const { repo, motor } = armar();
    repo.reservas.set('r-1', reserva());

    const { token, enlace } = await motor.crearEnlace('r-1', 'u-1');

    assert.ok(token.length > 10);
    assert.equal(enlace.reserva_id, 'r-1');
    assert.equal(enlace.estado, 'vigente');
    assert.equal(enlace.creado_por, 'u-1');
  });

  it('resolverPorToken devuelve enlace y reserva para un token vigente', async () => {
    const { repo, motor } = armar();
    repo.reservas.set('r-1', reserva());
    const { token, hash } = nuevoTokenEnlace();
    repo.enlaces.push({
      id: 'e-1',
      reserva_id: 'r-1',
      token_hash: hash,
      estado: 'vigente',
      expira_en: new Date(AHORA.getTime() + 3600_000),
    } as never);

    const { enlace, reserva: r } = await motor.resolverPorToken(token);

    assert.equal(enlace.id, 'e-1');
    assert.equal(r.id, 'r-1');
  });

  it('resolverPorToken marca vencido un enlace expirado', async () => {
    const { repo, motor, config } = armar();
    config.valores.whatsapp_agencia = '+584121234567';
    const { token } = nuevoTokenEnlace();
    const enlace = {
      id: 'e-1',
      reserva_id: 'r-1',
      token_hash: hashToken(token),
      estado: 'vigente',
      expira_en: new Date(AHORA.getTime() - 3600_000),
    };
    repo.enlaces.push(enlace as never);

    await assert.rejects(
      motor.resolverPorToken(token),
      (e) => e instanceof DomainError && e.codigo === 'ENLACE_VENCIDO',
    );
    assert.equal(enlace.estado, 'vencido');
  });
});
