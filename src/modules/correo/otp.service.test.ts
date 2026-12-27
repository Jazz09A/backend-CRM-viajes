import assert from 'node:assert/strict';
import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, it } from 'node:test';
import { DomainError } from '../../common/errors';
import type { AppConfig } from '../../config/configuration';
import { EmailOtpService } from './otp.service';
import type { EmailOtpStore } from './otp.store';
import type { MetricsService } from '../metrics/metrics.service';
import { CorreoFake } from './application/testing/correo-fake';

interface Registro {
  id: string;
  correo: string;
  hash_codigo: string;
  intentos: number;
  expira_en: Date;
  consumido_en: Date | null;
  creado_en: Date;
}

interface Verificacion {
  id: string;
  correo: string;
  hash_token: string;
  expira_en: Date;
  usado_en: Date | null;
  creado_en: Date;
}

class StoreMemoria {
  otps: Registro[] = [];
  verificaciones: Verificacion[] = [];
  logs: {
    reserva_id?: string;
    plantilla_clave: string;
    destinatario: string;
    asunto?: string | null;
    estado: string;
    proveedor_msg_id?: string | null;
    error?: string | null;
  }[] = [];
  private seq = 0;

  async findLatest(correo: string) {
    const lista = this.otps
      .filter((o) => o.correo === correo)
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime());
    return lista[0] ?? null;
  }

  async countSince(correo: string, since: Date) {
    return this.otps.filter(
      (o) => o.correo === correo && o.creado_en.getTime() > since.getTime(),
    ).length;
  }

  async saveOtp(data: {
    correo: string;
    hash_codigo: string;
    expira_en: Date;
    intentos: number;
    creado_en: Date;
  }) {
    const registro: Registro = { id: `otp-${++this.seq}`, consumido_en: null, ...data };
    this.otps.push(registro);
    return registro;
  }

  async incrementAttempts(id: string) {
    const o = this.otps.find((x) => x.id === id);
    if (o) o.intentos += 1;
  }

  async consume(id: string) {
    const o = this.otps.find((x) => x.id === id);
    if (o) o.consumido_en = new Date();
  }

  async delete(id: string) {
    this.otps = this.otps.filter((x) => x.id !== id);
  }

  async saveVerification(data: {
    correo: string;
    hash_token: string;
    expira_en: Date;
    creado_en: Date;
  }) {
    this.verificaciones.push({ id: `ver-${++this.seq}`, usado_en: null, ...data });
  }

  async findVerification(hashToken: string, correo: string) {
    return (
      this.verificaciones.find((v) => v.hash_token === hashToken && v.correo === correo) ??
      null
    );
  }

  async markVerificationUsed(id: string) {
    const v = this.verificaciones.find((x) => x.id === id);
    if (v) v.usado_en = new Date();
  }

  async logEmail(data: {
    reserva_id?: string;
    plantilla_clave: string;
    destinatario: string;
    asunto?: string | null;
    estado: string;
    proveedor_msg_id?: string | null;
    error?: string | null;
  }) {
    this.logs.push(data);
  }
}

interface LlamadaResend {
  url: string;
  body: {
    from: string;
    to: string[];
    subject: string;
    template?: { id: string; variables: Record<string, string> };
    attachments?: { filename: string; content: string }[];
    html?: string;
  };
}

function servicioCon(
  store: StoreMemoria,
  valores: Record<string, unknown>,
  fetchMock: (url: string, init: RequestInit) => Promise<Response>,
  correo = new CorreoFake(),
) {
  const config = { get: (clave: string) => valores[clave] } as unknown as ConfigService<
    AppConfig,
    true
  >;
  const metricas = {
    getEmailsTotalCounter: () => ({ inc: () => {} }),
  } as unknown as MetricsService;
  (globalThis as { fetch: typeof fetch }).fetch = fetchMock as typeof fetch;
  return new EmailOtpService(config, store as unknown as EmailOtpStore, metricas, correo);
}

const CORREO = 'Titular@Example.com';
const CORREO_NORM = 'titular@example.com';

function fetchOk(llamadas: LlamadaResend[]) {
  return async (url: string, init: RequestInit) => {
    llamadas.push({ url, body: JSON.parse(init.body as string) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'msg_resend_1' }),
    } as unknown as Response;
  };
}

function fetchFalla(llamadas: LlamadaResend[]) {
  return async (url: string, init: RequestInit) => {
    llamadas.push({ url, body: JSON.parse(init.body as string) });
    return { ok: false, status: 500 } as Response;
  };
}

function configEnvio(extra: Record<string, unknown> = {}) {
  return {
    nodeEnv: 'development',
    resendApiKey: 're_test',
    mailFrom: 'Escápate <reservas@escapatetour.app>',
    mailLogoUrl: 'https://staging.escapatetour.app/logo-escapate.png',
    supportWhatsapp: '+584125639874',
    otpSecret: 'secreto-de-prueba',
    resendTemplateOtp: 'email-verification',
    resendTemplateVoucher: 'booking-confirmation',
    ...extra,
  };
}

describe('EmailOtpService — solicitud en modo eco (sin RESEND_API_KEY)', () => {
  it('devuelve codigo_dev y registra email_log sin llamar a Resend', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk(llamadas));

    const resultado = await servicio.solicitar(CORREO, 'Ana Pérez');

    assert.equal(resultado.enviado, false);
    assert.equal(resultado.cooldownSeconds, 60);
    assert.match(resultado.codigo_dev!, /^\d{6}$/);
    assert.equal(llamadas.length, 0);
    assert.equal(store.logs.at(-1)?.estado, 'en_cola');
    assert.equal(store.logs.at(-1)?.plantilla_clave, 'otp');
    // El código en claro no se guarda: sólo el HMAC.
    const otp = store.otps.at(-1)!;
    assert.notEqual(otp.hash_codigo, resultado.codigo_dev);
    assert.match(otp.hash_codigo, /^[0-9a-f]{64}$/);
    // El correo se normaliza a minúsculas.
    assert.equal(otp.correo, CORREO_NORM);
  });

  it('aplica cooldown de 60 s entre solicitudes', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));
    await servicio.solicitar(CORREO, 'Ana');

    const error = await servicio
      .solicitar(CORREO, 'Ana')
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'OTP_COOLDOWN');
    assert.equal((error as DomainError).status, HttpStatus.TOO_MANY_REQUESTS);
  });

  it('limita a 5 solicitudes por hora por correo', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));
    const ahora = Date.now();
    for (let i = 0; i < 5; i++) {
      store.otps.push({
        id: `otp-viejo-${i}`,
        correo: CORREO_NORM,
        hash_codigo: 'x'.repeat(64),
        intentos: 0,
        expira_en: new Date(ahora + 3600_000),
        consumido_en: null,
        creado_en: new Date(ahora - 61_000),
      });
    }

    const error = await servicio
      .solicitar(CORREO, 'Ana')
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'OTP_LIMITE');
  });
});

describe('EmailOtpService — envío real por Resend (template id)', () => {
  it('envía con template.email-verification y variables del contrato', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const servicio = servicioCon(store, configEnvio(), fetchOk(llamadas));

    const resultado = await servicio.solicitar(CORREO, 'Ana Pérez', 'res-1');

    assert.equal(resultado.enviado, true);
    assert.equal(resultado.codigo_dev, undefined);
    assert.equal(llamadas.length, 1);
    const { url, body } = llamadas[0];
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(body.from, 'Escápate <reservas@escapatetour.app>');
    assert.deepEqual(body.to, [CORREO_NORM]);
    assert.match(body.subject, /^\d{6} es tu código de verificación$/);
    assert.equal(body.template?.id, 'email-verification');
    const vars = body.template?.variables ?? {};
    assert.equal(vars.NAME, 'Ana Pérez');
    assert.match(vars.CODE, /^\d{6}$/);
    assert.equal(vars.EXPIRES_MINUTES, '10');
    assert.equal(vars.LOGO_URL, 'https://staging.escapatetour.app/logo-escapate.png');
    assert.match(vars.YEAR, /^\d{4}$/);
    // Con template no se puede mandar html/text.
    assert.equal(body.html, undefined);
    assert.equal(store.logs.at(-1)?.estado, 'enviado');
    // El registro queda enlazado a la reserva y con el id del correo en Resend.
    const log = store.logs.at(-1) as Record<string, unknown>;
    assert.equal(log['reserva_id'], 'res-1');
    assert.equal(log['proveedor_msg_id'], 'msg_resend_1');
  });

  it('si Resend falla elimina el OTP (permite reintento) y registra fallido', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const servicio = servicioCon(store, configEnvio(), fetchFalla(llamadas));

    const error = await servicio
      .solicitar(CORREO, 'Ana')
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'CORREO_NO_ENVIADO');
    assert.equal(store.otps.length, 0);
    assert.equal(store.logs.at(-1)?.estado, 'fallido');
    assert.equal(store.logs.at(-1)?.plantilla_clave, 'otp');
  });
});

describe('EmailOtpService — flag CA_CORREO_PORT', () => {
  it('con el flag activo envía por el puerto sin tocar fetch', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const correo = new CorreoFake();
    correo.resultado = { enviado: true, msgId: 'msg_puerto_1' };
    const servicio = servicioCon(
      store,
      { ...configEnvio(), caFlags: { CORREO_PORT: true } },
      fetchOk(llamadas),
      correo,
    );

    const resultado = await servicio.solicitar(CORREO, 'Ana Pérez', 'res-1');

    assert.equal(resultado.enviado, true);
    assert.equal(llamadas.length, 0);
    assert.equal(correo.envios.length, 1);
    assert.equal(correo.envios[0].to, CORREO_NORM);
    assert.equal(correo.envios[0].templateId, 'email-verification');
    const log = store.logs.at(-1) as Record<string, unknown>;
    assert.equal(log['proveedor_msg_id'], 'msg_puerto_1');
  });

  it('en modo eco el flag no llega al puerto', async () => {
    const store = new StoreMemoria();
    const correo = new CorreoFake();
    const servicio = servicioCon(
      store,
      { nodeEnv: 'development', otpSecret: 'secreto-de-prueba', caFlags: { CORREO_PORT: true } },
      fetchOk([]),
      correo,
    );

    const resultado = await servicio.solicitar(CORREO, 'Ana');

    assert.equal(resultado.enviado, false);
    assert.ok(resultado.codigo_dev);
    assert.equal(correo.envios.length, 0);
  });
});

describe('EmailOtpService — verificación', () => {
  it('código incorrecto incrementa intentos y devuelve OTP_INVALIDO', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));
    const { codigo_dev } = await servicio.solicitar(CORREO, 'Ana');
    const malo = codigo_dev === '000000' ? '000001' : '000000';

    const error = await servicio
      .verificar(CORREO, malo)
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'OTP_INVALIDO');
    assert.equal(store.otps.at(-1)?.intentos, 1);
  });

  it('con 5 intentos fallidos devuelve OTP_INTENTOS_EXCEDIDOS', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));
    await servicio.solicitar(CORREO, 'Ana');
    store.otps.at(-1)!.intentos = 5;

    const error = await servicio
      .verificar(CORREO, '000000')
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'OTP_INTENTOS_EXCEDIDOS');
  });

  it('un OTP expirado devuelve OTP_EXPIRADO', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));
    const { codigo_dev } = await servicio.solicitar(CORREO, 'Ana');
    store.otps.at(-1)!.expira_en = new Date(Date.now() - 1000);

    const error = await servicio
      .verificar(CORREO, codigo_dev!)
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'OTP_EXPIRADO');
  });

  it('un correo sin solicitud devuelve OTP_NO_VIGENTE', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));

    const error = await servicio
      .verificar(CORREO, '123456')
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'OTP_NO_VIGENTE');
  });

  it('verificación correcta emite token de un solo uso y lo marca verificado', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, { nodeEnv: 'development' }, fetchOk([]));
    const { codigo_dev } = await servicio.solicitar(CORREO, 'Ana');

    const { verificationToken } = await servicio.verificar(CORREO, codigo_dev!);
    assert.match(verificationToken, /^[0-9a-f]{64}$/);
    // El OTP queda consumido: reusar el código falla.
    const errorReuso = await servicio
      .verificar(CORREO, codigo_dev!)
      .then(() => null)
      .catch((e: unknown) => e);
    assert.ok(errorReuso instanceof DomainError);
    assert.equal((errorReuso as DomainError).codigo, 'OTP_NO_VIGENTE');

    await servicio.marcarVerificado(CORREO, verificationToken);
    // El token es de un solo uso.
    const errorReusoToken = await servicio
      .marcarVerificado(CORREO, verificationToken)
      .then(() => null)
      .catch((e: unknown) => e);
    assert.ok(errorReusoToken instanceof DomainError);
    assert.equal((errorReusoToken as DomainError).codigo, 'OTP_VERIFICACION_INVALIDA');
  });
});

describe('EmailOtpService — envío del voucher', () => {
  const datosVoucher = {
    to: 'titular@example.com',
    customerName: 'Ana Pérez',
    voucherCode: 'V-001',
    tourName: 'Salto Ángel',
    tourDate: '15/01/2027',
    meetingTime: '06:00',
    meetingPoint: 'Hotel Centro',
    passengers: '2 adultos',
    total: '$1,200.00',
    paid: '$400.00',
    balance: '$800.00',
    status: 'Reserva confirmada',
    voucherUrl: 'https://api.example.com/public/voucher/vou-1/descarga-email?exp=1&sig=ab',
    pdf: Buffer.from('pdf-falso'),
    reservaId: 'res-9',
  };

  it('envía con template.booking-confirmation, variables del contrato y PDF adjunto', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const servicio = servicioCon(store, configEnvio(), fetchOk(llamadas));

    await servicio.enviarVoucher(datosVoucher);

    assert.equal(llamadas.length, 1);
    const { body } = llamadas[0];
    assert.equal(body.template?.id, 'booking-confirmation');
    const vars = body.template?.variables ?? {};
    assert.equal(vars.CUSTOMER_NAME, 'Ana Pérez');
    assert.equal(vars.VOUCHER_CODE, 'V-001');
    assert.equal(vars.VOUCHER_URL, datosVoucher.voucherUrl);
    assert.equal(vars.LOGO_URL, 'https://staging.escapatetour.app/logo-escapate.png');
    assert.equal(vars.SUPPORT_WHATSAPP, '584125639874');
    assert.equal(vars.SUPPORT_WHATSAPP_DISPLAY, '+584125639874');
    assert.match(vars.YEAR, /^\d{4}$/);
    assert.equal(body.attachments?.length, 1);
    assert.equal(body.attachments?.[0].filename, 'voucher-V-001.pdf');
    assert.equal(body.attachments?.[0].content, datosVoucher.pdf.toString('base64'));
    assert.equal(store.logs.at(-1)?.estado, 'enviado');
    assert.equal(store.logs.at(-1)?.plantilla_clave, 'voucher');
    assert.equal((store.logs.at(-1) as { reserva_id?: string }).reserva_id, 'res-9');
    assert.equal(
      (store.logs.at(-1) as { proveedor_msg_id?: string }).proveedor_msg_id,
      'msg_resend_1',
    );
  });

  it('si Resend falla registra fallido y propaga el error', async () => {
    const store = new StoreMemoria();
    const servicio = servicioCon(store, configEnvio(), fetchFalla([]));

    const error = await servicio
      .enviarVoucher(datosVoucher)
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'CORREO_NO_ENVIADO');
    assert.equal(store.logs.at(-1)?.estado, 'fallido');
    assert.equal(store.logs.at(-1)?.plantilla_clave, 'voucher');
  });
});

describe('EmailOtpService — flag CORREO_HABILITADO', () => {
  it('rechaza OTP sin generar, consumir ni registrar envíos', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const habilitado = servicioCon(store, { nodeEnv: 'development' }, fetchOk(llamadas));
    const { codigo_dev } = await habilitado.solicitar(CORREO, 'Ana');
    const { verificationToken } = await habilitado.verificar(CORREO, codigo_dev!);

    const deshabilitado = servicioCon(
      store,
      { nodeEnv: 'development', correoHabilitado: false },
      fetchOk(llamadas),
    );

    const solicitud = await deshabilitado
      .solicitar(CORREO, 'Ana')
      .then(() => null)
      .catch((e: unknown) => e);
    assert.ok(solicitud instanceof DomainError);
    assert.equal((solicitud as DomainError).codigo, 'CORREO_DESHABILITADO');
    assert.equal((solicitud as DomainError).status, HttpStatus.CONFLICT);

    const verificacion = await deshabilitado
      .verificar(CORREO, codigo_dev!)
      .then(() => null)
      .catch((e: unknown) => e);
    assert.ok(verificacion instanceof DomainError);
    assert.equal((verificacion as DomainError).codigo, 'CORREO_DESHABILITADO');

    const marcado = await deshabilitado
      .marcarVerificado(CORREO, verificationToken)
      .then(() => null)
      .catch((e: unknown) => e);
    assert.ok(marcado instanceof DomainError);
    assert.equal((marcado as DomainError).codigo, 'CORREO_DESHABILITADO');

    assert.equal(store.otps.length, 1);
    assert.equal(store.verificaciones.length, 1);
    assert.equal(store.verificaciones[0]?.usado_en, null);
    assert.equal(llamadas.length, 0);
  });

  it('rechaza el voucher sin llamar a Resend ni registrar email_log', async () => {
    const store = new StoreMemoria();
    const llamadas: LlamadaResend[] = [];
    const servicio = servicioCon(
      store,
      { ...configEnvio(), correoHabilitado: false },
      fetchOk(llamadas),
    );

    const error = await servicio
      .enviarVoucher({
        to: CORREO_NORM,
        customerName: 'Ana Pérez',
        voucherCode: 'V-001',
        tourName: 'Salto Ángel',
        tourDate: '15/01/2027',
        meetingTime: '06:00',
        meetingPoint: 'Hotel Centro',
        passengers: '2 adultos',
        total: '$1,200.00',
        paid: '$400.00',
        balance: '$800.00',
        status: 'Reserva confirmada',
        voucherUrl: 'https://api.example.com/public/voucher/vou-1/descarga-email?exp=1&sig=ab',
      })
      .then(() => null)
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal((error as DomainError).codigo, 'CORREO_DESHABILITADO');
    assert.equal(llamadas.length, 0);
    assert.equal(store.logs.length, 0);
  });
});
