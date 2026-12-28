import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EnlaceReserva, Firma, Pasajero, PlantillaTerminosVersion, Reserva } from '../../../database/entities';
import { cifrarTexto } from '../../../common/datos-sensibles';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import { FirmarUC } from './firmar';
import type { ContextoFlujo } from './contexto';
import { ConfigFake, RepoFake, SmFake } from '../../reservas/application/testing/fakes';
import { ArchivoFake, ContextoFake, IdempotenciaFake, VoucherFake } from './testing/fakes';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';

const AHORA = new Date('2026-12-15T10:00:00Z');
const PNG_B64 = Buffer.from('png-firma').toString('base64');

const reservaDe = (parcial: Partial<Reserva> = {}): Reserva =>
  ({
    id: 'res-1',
    estado: 'confirmada',
    estado_pago: 'pendiente',
    version: 7,
    fecha_tour_id: 'ft-1',
    terminos_version_id: 'tv-1',
    ...parcial,
  }) as Reserva;

const enlaceDe = (): EnlaceReserva => ({ id: 'enl-1', reserva_id: 'res-1', estado: 'usado' }) as EnlaceReserva;

const pasajero = (parcial: Partial<Pasajero> = {}): Pasajero =>
  ({
    id: `p-${Math.random().toString(36).slice(2, 8)}`,
    reserva_id: 'res-1',
    nombre: 'Ana Pérez',
    tipo_doc: 'V',
    categoria: 'adulto',
    documento_enc: cifrarTexto('12345678'),
    fecha_nacimiento_enc: cifrarTexto('1990-01-01'),
    documento_imagen_id: 'arc-doc',
    respuestas: {},
    ...parcial,
  }) as Pasajero;

const ctxDe = (reserva: Reserva, parcial: Partial<ContextoFlujo> = {}): ContextoFlujo =>
  ({
    enlace: enlaceDe(),
    reserva,
    pasajeros: [],
    fecha: { id: 'ft-1', tour_id: 't-1', estado: 'publicada', fecha_salida: '2027-06-20' } as ContextoFlujo['fecha'],
    tour: { id: 't-1' },
    formVersion: null,
    tarifas: [],
    cupos: [],
    puntos: [],
    puntosTour: [],
    firma: null,
    voucher: null,
    pagos: [],
    ajustes: [],
    lineas: [],
    config: new Map<string, unknown>(),
    politica: null,
    tasa: null,
    ...parcial,
  }) as unknown as ContextoFlujo;

const versionDe = (): PlantillaTerminosVersion =>
  ({ id: 'tv-1', contenido: 'Texto de términos', hash_sha256: 'hash-version', estado: 'publicada' }) as PlantillaTerminosVersion;

const bodyOk = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  scroll_completo: true,
  n_trazos: 4,
  longitud_px: 400,
  duracion_ms: 900,
  firma_png_base64: PNG_B64,
  version_terminos_id: 'tv-1',
  ...extra,
});

const armar = (reserva: Reserva, ctx?: ContextoFlujo) => {
  const ctxGw = new ContextoFake();
  ctxGw.ctx = ctx ?? ctxDe(reserva);
  const repo = new RepoFake();
  repo.reservas.set(reserva.id, reserva);
  repo.terminosVersions.push(versionDe());
  const idem = new IdempotenciaFake();
  const sm = new SmFake();
  sm.resolucion = { reserva, enlace: enlaceDe() };
  const config = new ConfigFake();
  const archivos = new ArchivoFake();
  const vouchers = new VoucherFake();
  const uc = new FirmarUC(
    ctxGw,
    repo,
    idem,
    sm as unknown as ReservaStateMachine,
    config,
    archivos,
    vouchers,
    new RelojFijo(AHORA),
  );
  return { repo, idem, sm, archivos, vouchers, uc };
};

describe('FirmarUC', () => {
  it('firma: guarda la imagen, crea la firma vigente, transiciona y dispara voucher', async () => {
    const reserva = reservaDe();
    const { repo, idem, sm, archivos, vouchers, uc } = armar(reserva);

    const res = await uc.ejecutar('tok', bodyOk(), '1.2.3.4', 'Mozilla/5.0', 'idem-1');

    assert.equal(res.ok, true);
    assert.ok(res.hash_imagen);
    assert.equal(archivos.subidas.length, 1);
    assert.equal(archivos.subidas[0].proposito, 'firma_cliente');
    assert.equal(archivos.subidas[0].mime, 'image/png');
    const firma = repo.firmas[0];
    assert.equal(firma.vigente, true);
    assert.equal(firma.archivo_id, 'arc-1');
    assert.equal(firma.terminos_version_id, 'tv-1');
    assert.equal(firma.ip, '1.2.3.4');
    assert.equal(firma.scroll_completo, true);
    assert.equal(sm.transiciones[0].evento, 'firmar');
    assert.deepEqual(vouchers.procesadas, ['res-1']);
    // Idempotencia: la respuesta queda guardada bajo la clave.
    assert.ok(idem.store.has('firma|res-1|idem-1'));
  });

  it('reintento con firma vigente: no duplica ni transiciona', async () => {
    const reserva = reservaDe();
    const { repo, sm, uc } = armar(reserva);
    repo.firmas.push({
      id: 'f-previa',
      reserva_id: 'res-1',
      vigente: true,
      hash_imagen: 'sha-previa',
      firmada_en: new Date('2026-12-01T00:00:00Z'),
    } as Firma);

    const res = await uc.ejecutar('tok', bodyOk());

    assert.equal(res.ok, true);
    assert.equal(res.hash_imagen, 'sha-previa');
    assert.equal(res.version, 7);
    assert.equal(repo.firmas.length, 1);
    assert.equal(sm.transiciones.length, 0);
  });

  it('reintento con misma clave idempotente devuelve la respuesta guardada', async () => {
    const reserva = reservaDe();
    const { idem, sm, uc } = armar(reserva);
    idem.store.set('firma|res-1|k-9', { ok: true, hash_imagen: 'sha-k', firmada_en: 'x', version: 42 });

    const res = await uc.ejecutar('tok', bodyOk(), undefined, undefined, 'k-9');

    assert.equal(res.version, 42);
    assert.equal(sm.transiciones.length, 0);
  });

  it('pasajero editado en pendiente_firma sin datos → VALIDACION sin firmar', async () => {
    const reserva = reservaDe({ estado: 'pendiente_firma' });
    const ctx = ctxDe(reserva, {
      pasajeros: [
        pasajero({ es_titular: true, ref_cliente: 'ref-a' }),
        pasajero({ ref_cliente: 'ref-nuevo', nombre: '', documento_imagen_id: null }),
      ],
    });
    const { repo, sm, uc } = armar(reserva, ctx);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) =>
        e instanceof DomainError &&
        e.codigo === 'VALIDACION' &&
        (e.detalles ?? []).every((d) => d.pasajero_ref === 'ref-nuevo'),
    );
    assert.equal(repo.firmas.length, 0);
    assert.equal(sm.transiciones.length, 0);
  });

  it('sin scroll ni términos aceptados → VALIDACION', async () => {
    const reserva = reservaDe({ terminos_version_id: null });
    const { uc } = armar(reserva);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ scroll_completo: false })),
      (e) => e instanceof DomainError && e.codigo === 'VALIDACION',
    );
  });

  it('términos ya aceptados en la reserva permiten firmar sin scroll', async () => {
    const reserva = reservaDe();
    const { uc } = armar(reserva);

    const res = await uc.ejecutar('tok', bodyOk({ scroll_completo: false }));

    assert.equal(res.ok, true);
  });

  it('trazos insuficientes → FIRMA_INVALIDA', async () => {
    const { uc } = armar(reservaDe());

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ n_trazos: 0 })),
      (e) => e instanceof DomainError && e.codigo === 'FIRMA_INVALIDA',
    );
    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ longitud_px: 100 })),
      (e) => e instanceof DomainError && e.codigo === 'FIRMA_INVALIDA',
    );
    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ duracion_ms: 100 })),
      (e) => e instanceof DomainError && e.codigo === 'FIRMA_INVALIDA',
    );
  });

  it('sin imagen → FIRMA_INVALIDA', async () => {
    const { uc } = armar(reservaDe());

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ firma_png_base64: '' })),
      (e) => e instanceof DomainError && e.codigo === 'FIRMA_INVALIDA',
    );
  });

  it('acepta imagen_png_base64 como alias de compatibilidad', async () => {
    const { archivos, uc } = armar(reservaDe());

    const res = await uc.ejecutar('tok', bodyOk({ firma_png_base64: undefined, imagen_png_base64: PNG_B64 }));

    assert.equal(res.ok, true);
    assert.equal(archivos.subidas.length, 1);
  });

  it('versión de términos inexistente → VALIDACION', async () => {
    const { uc } = armar(reservaDe({ terminos_version_id: 'tv-inexistente' }));

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ version_terminos_id: 'tv-inexistente' })),
      (e) => e instanceof DomainError && e.codigo === 'VALIDACION',
    );
  });

  it('reserva cerrada → RESERVA_CERRADA sin firmar', async () => {
    const { repo, uc } = armar(reservaDe({ estado: 'completada' }));

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'RESERVA_CERRADA',
    );
    assert.equal(repo.firmas.length, 0);
  });
});
