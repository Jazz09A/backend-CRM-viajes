import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PublicoService } from './publico.service';
import { RelojFijo } from '../../common/reloj';

function fixture(opts: { firmaExistente?: boolean } = {}) {
  const reserva = {
    id: 'res-1',
    estado: 'pendiente_firma',
    version: 3,
    expira_en: null,
    fecha_tour_id: 'fecha-1',
    ultima_actividad_en: new Date(),
  };
  const eventos: string[] = [];
  const disparos: string[] = [];
  const firmaVigente = opts.firmaExistente
    ? {
        id: 'firma-previa',
        reserva_id: 'res-1',
        vigente: true,
        hash_imagen: 'hash',
        hash_documento: 'doc',
        terminos_version_id: 'ter-1',
        firmada_en: new Date(),
        ip: '127.0.0.1',
        user_agent: 'test',
        trazos: { n_trazos: 1, longitud_px: 200, duracion_ms: 400 },
      }
    : null;

  const reservasRepo = {
    findOne: async () => reserva,
    findOneByOrFail: async () => reserva,
    save: async (r: typeof reserva) => r,
  };
  const firmasRepo = {
    findOne: async () => firmaVigente,
    create: (data: Record<string, unknown>) => ({ id: 'firma-1', ...data }),
    save: async (firma: Record<string, unknown>) => firma,
  };
  const stateMachine = {
    resolverPorToken: async () => ({ reserva, enlace: null }),
    transicionar: async () => {
      eventos.push('transicion');
      reserva.estado = 'confirmada';
      reserva.version += 1;
      return reserva;
    },
  };
  const vouchersService = {
    procesarPendienteEnSegundoPlano: async (reservaId: string) => {
      eventos.push('disparo');
      disparos.push(reservaId);
    },
  };
  const archivosService = { subir: async () => 'archivo-1' };

  const service = new PublicoService(
    {} as never,
    reservasRepo as never,
    {} as never,
    { findOne: async () => null } as never,
    { find: async () => [] } as never,
    { findOne: async () => ({ id: 'fecha-1', tour_id: 'tour-1' }) } as never,
    { find: async () => [] } as never,
    { findOne: async () => ({ id: 'tour-1' }) } as never,
    { findOne: async () => null } as never,
    { find: async () => [] } as never,
    { find: async () => [] } as never,
    { find: async () => [] } as never,
    firmasRepo as never,
    {} as never,
    { findOne: async () => null } as never,
    { find: async () => [] } as never,
    { find: async () => [] } as never,
    {} as never,
    { findOne: async () => ({ id: 'ter-1', contenido: 'Términos', hash_sha256: 'hash', estado: 'publicada' }) } as never,
    {} as never,
    { findOne: async () => null } as never,
    { find: async () => [] } as never,
    { find: async () => [] } as never,
    { findOne: async () => ({ id: 'archivo-1' }) } as never,
    stateMachine as never,
    { listar: async () => ({}) } as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    archivosService as never,
    vouchersService as never,
    { habilitado: true } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new RelojFijo(new Date()),
  );

  return { service, eventos, disparos, reserva };
}

const bodyFirma = {
  scroll_completo: true,
  trazos: { n_trazos: 2, longitud_px: 300, duracion_ms: 600 },
  firma_png_base64: 'aGk=',
  version_terminos_id: 'ter-1',
};

describe('PublicoService.firmar — disparo del voucher', () => {
  it('arranca el voucher inmediatamente después de confirmar la firma', async () => {
    const f = fixture();

    const respuesta = await f.service.firmar('token', bodyFirma, '127.0.0.1', 'test');

    assert.equal(respuesta.ok, true);
    assert.equal(f.reserva.estado, 'confirmada');
    assert.deepEqual(f.disparos, ['res-1']);
    assert.deepEqual(f.eventos, ['transicion', 'disparo']);
  });

  it('una firma ya vigente no vuelve a disparar la generación', async () => {
    const f = fixture({ firmaExistente: true });

    const respuesta = await f.service.firmar('token', bodyFirma, '127.0.0.1', 'test');

    assert.equal(respuesta.ok, true);
    assert.deepEqual(f.disparos, []);
    assert.deepEqual(f.eventos, []);
  });
});
