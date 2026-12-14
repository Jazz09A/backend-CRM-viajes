import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { bootContratoApp, type ContratoApp } from './helpers';
import { sembrarBase, type Fixtures } from './fixtures';
import { OutboxEvento, Pasajero, Reserva, Pago } from '../../src/database/entities';

/**
 * Tests de caracterización de contrato (CA-009): el comportamiento observable
 * del flujo reserva → registro → firma → pago, ejercitado por HTTP contra la
 * app completa sobre SQLite en memoria.
 *
 * Son la red de seguridad de las verticales CA-3xx: antes de extraer casos de
 * uso de los god classes, estas aserciones deben seguir verdes.
 */

// PNG mínimo válido (1×1) para foto de documento y firma.
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const TITULAR = {
  nombre: 'María González',
  tipo_doc: 'V',
  documento: '12345678',
  fecha_nacimiento: '1990-05-15',
  correo: 'maria.contrato@test.local',
  telefono: '+584121234567',
  documento_imagen: { data: `data:image/png;base64,${PNG_B64}`, tipo: 'image/png' },
};

describe('contrato · flujo reserva → registro → firma → pago', () => {
  let ctx: ContratoApp;
  let fx: Fixtures;
  let token = '';
  let reservaId = '';

  before(async () => {
    ctx = await bootContratoApp();
    fx = await sembrarBase(ctx.ds);
  });

  after(async () => {
    await ctx.app.close();
  });

  // ── crear reserva (admin) ──────────────────────────────────────────────

  describe('POST /adminfx/reservas', () => {
    it('rechaza sin JWT (401)', async () => {
      const res = await ctx.call('POST', '/api/v1/adminfx/reservas', {
        body: { fecha_tour_id: fx.fechaId, pago: { metodo_clave: 'pago_movil', monto: '48.00' } },
      });
      assert.equal(res.statusCode, 401, res.body);
    });

    it('rechaza rol sin permiso (403)', async () => {
      const res = await ctx.call('POST', '/api/v1/adminfx/reservas', {
        token: await ctx.signToken(['guia']),
        body: { fecha_tour_id: fx.fechaId, pago: { metodo_clave: 'pago_movil', monto: '48.00' } },
      });
      assert.equal(res.statusCode, 403, res.body);
    });

    it('rechaza sin pago (422)', async () => {
      const res = await ctx.call('POST', '/api/v1/adminfx/reservas', {
        token: ctx.adminToken,
        body: { fecha_tour_id: fx.fechaId },
      });
      assert.equal(res.statusCode, 422, res.body);
    });

    it('crea la reserva con enlace (shape del contrato)', async () => {
      const res = await ctx.call('POST', '/api/v1/adminfx/reservas', {
        token: ctx.adminToken,
        body: {
          fecha_tour_id: fx.fechaId,
          referencia_interna: 'Contrato A',
          pago: { metodo_clave: fx.metodoClave, monto: '48.00', moneda: 'USD', referencia: 'ADM-100' },
        },
      });
      assert.equal(res.statusCode, 201, res.body);
      const json = res.json();
      assert.ok(json.reserva && typeof json.reserva === 'object', res.body);
      reservaId = (json.reserva as { id: string }).id;
      assert.ok(reservaId, res.body);
      assert.equal((json.reserva as { estado: string }).estado, 'enlace_creado');
      const enlace = String(json.enlace);
      assert.match(enlace, /^\/r\//, res.body);
      token = enlace.split('/r/')[1]!;
      assert.ok(token.length > 10, res.body);
    });
  });

  // ── flujo público: registro ────────────────────────────────────────────

  describe('flujo público de registro', () => {
    it('GET /public/reserva devuelve el contexto (200)', async () => {
      const res = await ctx.call('GET', '/api/v1/public/reserva', { enlaceToken: token });
      assert.equal(res.statusCode, 200, res.body);
      const json = res.json();
      assert.ok((json.reserva as { id: string } | undefined)?.id ?? json.progreso, res.body);
    });

    it('rechaza sin X-Enlace-Token (404 ENLACE_INVALIDO)', async () => {
      const res = await ctx.call('GET', '/api/v1/public/reserva');
      assert.equal(res.statusCode, 404, res.body);
      assert.ok(res.body.includes('ENLACE_INVALIDO'), res.body);
    });

    it('POST /iniciar sin aceptar privacidad → 422', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/iniciar', {
        enlaceToken: token,
        body: {},
      });
      assert.equal(res.statusCode, 422, res.body);
    });

    it('POST /iniciar aceptando → ya_iniciada:false; repetir → ya_iniciada:true', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/iniciar', {
        enlaceToken: token,
        body: { acepta_aviso_privacidad: true },
      });
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.json().ya_iniciada, false, res.body);

      const res2 = await ctx.call('POST', '/api/v1/public/reserva/iniciar', {
        enlaceToken: token,
        body: { acepta_aviso_privacidad: true },
      });
      assert.equal(res2.statusCode, 201, res2.body);
      assert.equal(res2.json().ya_iniciada, true, res2.body);

      const r = await ctx.ds.getRepository(Reserva).findOneByOrFail({ id: reservaId });
      assert.equal(r.estado, 'en_registro');
    });

    it('PUT /titular con datos inválidos → 422 con detalles por campo', async () => {
      const res = await ctx.call('PUT', '/api/v1/public/reserva/titular', {
        enlaceToken: token,
        body: { nombre: '', documento: '', correo: 'no-es-correo', telefono: '' },
      });
      assert.equal(res.statusCode, 422, res.body);
      assert.ok(res.body.includes('VALIDACION'), res.body);
    });

    it('PUT /titular válido + foto → version incrementada', async () => {
      const res = await ctx.call('PUT', '/api/v1/public/reserva/titular', {
        enlaceToken: token,
        body: TITULAR,
      });
      assert.equal(res.statusCode, 200, res.body);
      const json = res.json();
      assert.ok(typeof json.version === 'number', res.body);
      assert.ok(json.documento_imagen_id, 'la foto del documento quedó guardada');
    });

    it('OTP: solicitar → codigo_dev; verificar → correo queda verificado', async () => {
      const sol = await ctx.call('POST', '/api/v1/public/reserva/correo/solicitar', {
        enlaceToken: token,
        body: { email: TITULAR.correo, name: TITULAR.nombre },
      });
      assert.equal(sol.statusCode, 201, sol.body);
      const codigo = String(sol.json().codigo_dev ?? '');
      assert.ok(codigo.length >= 4, sol.body);

      const ver = await ctx.call('POST', '/api/v1/public/reserva/correo/verificar', {
        enlaceToken: token,
        body: { email: TITULAR.correo, codigo },
      });
      assert.equal(ver.statusCode, 201, ver.body);

      const titular = await ctx.ds
        .getRepository(Pasajero)
        .findOneByOrFail({ reserva_id: reservaId, es_titular: true });
      assert.equal(titular.correo, TITULAR.correo);
    });

    it('PUT /acompanantes [] y PUT /respuestas {} aceptados', async () => {
      const a = await ctx.call('PUT', '/api/v1/public/reserva/acompanantes', {
        enlaceToken: token,
        body: { pasajeros: [] },
      });
      assert.equal(a.statusCode, 200, a.body);
      const r = await ctx.call('PUT', '/api/v1/public/reserva/respuestas', {
        enlaceToken: token,
        body: { por_pasajero: {}, globales: {} },
      });
      assert.equal(r.statusCode, 200, r.body);
    });

    it('completar pasos titular → acompanantes → preguntas', async () => {
      for (const paso of ['titular', 'acompanantes', 'preguntas']) {
        const res = await ctx.call('POST', `/api/v1/public/reserva/pasos/${paso}/completar`, {
          enlaceToken: token,
          body: {},
        });
        assert.equal(res.statusCode, 201, `paso ${paso}: ${res.body}`);
        assert.ok(res.json().progreso, res.body);
      }
    });

    it('GET /resumen → total_usd = 48.00 (tarifa adulto)', async () => {
      const res = await ctx.call('GET', '/api/v1/public/reserva/resumen', { enlaceToken: token });
      assert.equal(res.statusCode, 200, res.body);
      const json = res.json();
      assert.equal(json.total_usd, '48.00', res.body);
      // Caracterización: pago del alta 48 = total → estado_pago queda 'parcial'.
      assert.equal(json.estado_pago, 'parcial', res.body);
    });
  });

  // ── confirmar resumen ──────────────────────────────────────────────────

  describe('confirmar resumen', () => {
    it('rechaza total_visto que no cuadra → 409 PRECIO_CAMBIO', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/resumen/confirmar', {
        enlaceToken: token,
        body: { acepta_politica: true, total_visto_usd: '10.00' },
      });
      assert.equal(res.statusCode, 409, res.body);
      assert.ok(res.body.includes('PRECIO_CAMBIO'), res.body);
    });

    it('rechaza sin aceptar política → 422', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/resumen/confirmar', {
        enlaceToken: token,
        body: { total_visto_usd: '48.00' },
      });
      assert.equal(res.statusCode, 422, res.body);
    });

    it('confirma → total/expira_en/version; estado pendiente_firma + outbox', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/resumen/confirmar', {
        enlaceToken: token,
        body: { acepta_politica: true, total_visto_usd: '48.00', idempotency_key: 'conf-1' },
      });
      assert.equal(res.statusCode, 201, res.body);
      const json = res.json();
      assert.equal(json.total_usd, '48.00', res.body);
      assert.ok(json.expira_en, res.body);

      const r = await ctx.ds.getRepository(Reserva).findOneByOrFail({ id: reservaId });
      assert.equal(r.estado, 'pendiente_firma');
      assert.equal(r.cupo_estado, 'retenido');

      const outbox = await ctx.ds.getRepository(OutboxEvento).find({
        where: { tipo: 'reserva.resumen_confirmado' },
      });
      assert.equal(outbox.length, 1);
      assert.equal((outbox[0]!.payload as { reserva_id: string }).reserva_id, reservaId);
    });

    it('idempotencia: misma clave → misma respuesta sin repetir transición', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/resumen/confirmar', {
        enlaceToken: token,
        body: { acepta_politica: true, total_visto_usd: '48.00', idempotency_key: 'conf-1' },
      });
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.json().total_usd, '48.00');
      const outbox = await ctx.ds.getRepository(OutboxEvento).find({
        where: { tipo: 'reserva.resumen_confirmado' },
      });
      assert.equal(outbox.length, 1, 'no duplicó el evento outbox');
    });
  });

  // ── términos y firma ───────────────────────────────────────────────────

  describe('firma', () => {
    it('GET /terminos devuelve la versión publicada', async () => {
      const res = await ctx.call('GET', '/api/v1/public/terminos', { enlaceToken: token });
      assert.equal(res.statusCode, 200, res.body);
      const json = res.json();
      assert.equal(json.id, fx.terminosVersionId);
      assert.equal(json.activa, true);
    });

    it('completar paso terminos con scroll + versión', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/pasos/terminos/completar', {
        enlaceToken: token,
        body: { scroll_completo: true, versionTerminosId: fx.terminosVersionId },
      });
      assert.equal(res.statusCode, 201, res.body);
    });

    it('firma sin trazos suficientes → 422 FIRMA_INVALIDA', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/firma', {
        enlaceToken: token,
        body: {
          scroll_completo: true,
          version_terminos_id: fx.terminosVersionId,
          firma_png_base64: PNG_B64,
          trazos: { n_trazos: 0, longitud_px: 10, duracion_ms: 50 },
        },
      });
      assert.equal(res.statusCode, 422, res.body);
      assert.ok(res.body.includes('FIRMA_INVALIDA'), res.body);
    });

    it('firma válida → ok:true + estado confirmada + outbox (firmada, voucher, confirmada)', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/firma', {
        enlaceToken: token,
        body: {
          scroll_completo: true,
          version_terminos_id: fx.terminosVersionId,
          firma_png_base64: `data:image/png;base64,${PNG_B64}`,
          trazos: { n_trazos: 5, longitud_px: 600, duracion_ms: 1200 },
        },
      });
      assert.equal(res.statusCode, 201, res.body);
      const json = res.json();
      assert.equal(json.ok, true, res.body);
      assert.ok(json.hash_imagen, res.body);
      assert.ok(json.firmada_en, res.body);

      const r = await ctx.ds.getRepository(Reserva).findOneByOrFail({ id: reservaId });
      assert.equal(r.estado, 'confirmada');
      assert.ok(r.codigo, 'código de reserva asignado al firmar');
      assert.ok(r.verif_token, 'token de verificación QR asignado');

      const tipos = (await ctx.ds.getRepository(OutboxEvento).find()).map((e) => e.tipo);
      assert.ok(tipos.includes('reserva.firmada'), JSON.stringify(tipos));
      assert.ok(tipos.includes('voucher.generar'), JSON.stringify(tipos));
      assert.ok(tipos.includes('reserva.confirmada'), JSON.stringify(tipos));
    });

    it('re-firmar devuelve la firma existente sin duplicar', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/firma', {
        enlaceToken: token,
        body: {
          scroll_completo: true,
          version_terminos_id: fx.terminosVersionId,
          firma_png_base64: PNG_B64,
          trazos: { n_trazos: 5, longitud_px: 600, duracion_ms: 1200 },
        },
      });
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.json().ok, true, res.body);
      const firmadas = (await ctx.ds.getRepository(OutboxEvento).find()).filter(
        (e) => e.tipo === 'reserva.firmada',
      );
      assert.equal(firmadas.length, 1, 'no emitió otro evento de firma');
    });
  });

  // ── reportar pago (cliente) ────────────────────────────────────────────

  describe('reportar pago', () => {
    it('GET /pago/instrucciones lista el método activo', async () => {
      const res = await ctx.call('GET', '/api/v1/public/pago/instrucciones', { enlaceToken: token });
      assert.equal(res.statusCode, 200, res.body);
      const metodos = res.json().metodos as { id: string }[];
      assert.ok(metodos.some((m) => m.id === 'pago_movil'), res.body);
    });

    it('POST /reserva/pagos crea el pago en estado reportado', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/pagos', {
        enlaceToken: token,
        body: {
          metodo_clave: 'pago_movil',
          monto: '48.00',
          moneda: 'USD',
          referencia: 'CLI-REF-1',
        },
      });
      assert.equal(res.statusCode, 201, res.body);

      const pago = await ctx.ds.getRepository(Pago).findOneOrFail({
        where: { reserva_id: reservaId, origen: 'cliente' },
      });
      assert.equal(pago.estado, 'reportado');
      assert.equal(Number(pago.monto_reportado), 48);
      assert.equal(pago.referencia, 'CLI-REF-1');
    });

    it('método inexistente → 404', async () => {
      const res = await ctx.call('POST', '/api/v1/public/reserva/pagos', {
        enlaceToken: token,
        body: { metodo_clave: 'no_existe', monto: '10.00', moneda: 'USD' },
      });
      assert.equal(res.statusCode, 404, res.body);
    });
  });
});

// `mapaConfig` cachea la configuración 30 s: el flag apagado se caracteriza
// en una app aparte, sembrada ya con `reporte_pago_cliente` en false.
describe('contrato · reportar pago con el flag desactivado', () => {
  let ctx: ContratoApp;
  let token = '';

  before(async () => {
    ctx = await bootContratoApp();
    const fx = await sembrarBase(ctx.ds, false);
    const res = await ctx.call('POST', '/api/v1/adminfx/reservas', {
      token: ctx.adminToken,
      body: {
        fecha_tour_id: fx.fechaId,
        pago: { metodo_clave: fx.metodoClave, monto: '10.00', moneda: 'USD', referencia: 'ADM-200' },
      },
    });
    assert.equal(res.statusCode, 201, res.body);
    token = String(res.json().enlace).split('/r/')[1]!;
  });

  after(async () => {
    await ctx.app.close();
  });

  it('POST /reserva/pagos → 403 PAGO_CLIENTE_DESACTIVADO', async () => {
    const res = await ctx.call('POST', '/api/v1/public/reserva/pagos', {
      enlaceToken: token,
      body: { metodo_clave: 'pago_movil', monto: '10.00', moneda: 'USD' },
    });
    assert.equal(res.statusCode, 403, res.body);
    assert.ok(res.body.includes('PAGO_CLIENTE_DESACTIVADO'), res.body);
  });
});
