import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailOtpStore } from './otp.store';
import { DomainError } from '../../common/errors';
import { MetricsService } from '../metrics/metrics.service';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { AppConfig } from '../../config/configuration';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 min
const COOLDOWN_MS = 60 * 1000; // 60 s
const MAX_ATTEMPTS = 5;
const MAX_REQUESTS_PER_HOUR = 5;
const VERIFICATION_TTL_MS = 30 * 60 * 1000; // 30 min
const RESEND_API_URL = 'https://api.resend.com/emails';

interface CorreoAdjunto {
  filename: string;
  content: string; // base64
}

interface EnvioCorreo {
  to: string;
  subject: string;
  /** Alias o id del template publicado en Resend. */
  templateId: string;
  /** Variables del template (nombres case-sensitive, UPPER_SNAKE). */
  variables: Record<string, string>;
  attachments?: CorreoAdjunto[];
}

export interface SendVoucherRequest {
  to: string;
  customerName: string;
  voucherCode: string;
  tourName: string;
  tourDate: string;
  meetingTime: string;
  meetingPoint: string;
  passengers: string;
  total: string;
  paid: string;
  balance: string;
  status: string;
  voucherUrl: string;
  pdf?: Buffer;
  /** Reserva dueña del correo: queda en `email_log.reserva_id`. */
  reservaId?: string;
}

/** Normaliza un correo a minúsculas sin espacios. */
function normalizarCorreo(email: string): string {
  return email.trim().toLowerCase();
}

@Injectable()
export class EmailOtpService {
  constructor(
    private readonly config: ConfigService<AppConfig, true>,
    private readonly store: EmailOtpStore,
    private readonly metrics: MetricsService,
  ) {}

  private get secreto(): string {
    const propio = this.config.get('otpSecret', { infer: true });
    if (propio) return propio;

    // Sin OTP_SECRET se deriva una clave propia de JWT_SECRET para no reutilizar
    // el mismo secreto en dos propósitos. En producción se recomienda definir
    // OTP_SECRET explícitamente.
    const jwt = this.config.get('jwtSecret', { infer: true });
    if (jwt) {
      return createHmac('sha256', jwt).update('otp-email-verification').digest('hex');
    }
    if ((this.config.get('nodeEnv', { infer: true }) ?? 'development') !== 'production') {
      return 'dev-otp-secret';
    }
    throw new DomainError(
      HttpStatus.INTERNAL_SERVER_ERROR,
      'ERROR_INTERNO',
      'Falta configurar OTP_SECRET.',
    );
  }

  private hash(value: string): string {
    return createHmac('sha256', this.secreto).update(value).digest('hex');
  }

  private igualesSeguro(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    return ba.length === bb.length && timingSafeEqual(ba, bb);
  }

  get habilitado(): boolean {
    const valor = this.config.get('correoHabilitado', { infer: true });
    if (typeof valor === 'boolean') return valor;
    return (this.config.get('nodeEnv', { infer: true }) ?? 'development') !== 'production';
  }

  private asegurarHabilitado(): void {
    if (this.habilitado) return;
    throw new DomainError(
      HttpStatus.CONFLICT,
      'CORREO_DESHABILITADO',
      'Las funciones de correo están deshabilitadas en este entorno.',
    );
  }

  /**
   * Modo eco: no envía correo y el código viaja en la respuesta (`codigo_dev`)
   * para probar el flujo en desarrollo/staging. Se activa de forma explícita
   * con `OTP_DEV_ECHO=true` (cualquier entorno) o, sólo fuera de producción,
   * cuando no hay `RESEND_API_KEY` — en producción sin clave el envío falla
   * con `CORREO_NO_CONFIGURADO` en vez de filtrar el código.
   */
  private get devEcho(): boolean {
    if (this.config.get('otpDevEcho', { infer: true })) return true;
    const nodeEnv = this.config.get('nodeEnv', { infer: true }) ?? 'development';
    return nodeEnv !== 'production' && !this.config.get('resendApiKey', { infer: true });
  }

  /**
   * Envía un correo con un template publicado de Resend (vía HTTP, sin SDK).
   * Devuelve `enviado=false` en modo eco; si no, el id del mensaje de Resend
   * (`proveedor_msg_id` en `email_log`, para consultar la entrega después).
   */
  private async enviarCorreo(
    envio: EnvioCorreo,
  ): Promise<{ enviado: boolean; msgId?: string }> {
    this.asegurarHabilitado();
    if (this.devEcho) return { enviado: false };

    const apiKey = this.config.get('resendApiKey', { infer: true });
    const from = this.config.get('mailFrom', { infer: true });
    if (!apiKey || !from) {
      throw new DomainError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'CORREO_NO_CONFIGURADO',
        'Falta configurar RESEND_API_KEY y MAIL_FROM.',
      );
    }

    const respuesta = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [envio.to],
        subject: envio.subject,
        template: {
          id: envio.templateId,
          variables: envio.variables,
        },
        ...(envio.attachments ? { attachments: envio.attachments } : {}),
      }),
    });

    if (!respuesta.ok) {
      throw new DomainError(
        HttpStatus.BAD_GATEWAY,
        'CORREO_NO_ENVIADO',
        `No se pudo enviar el correo (${respuesta.status}).`,
      );
    }

    let msgId: string | undefined;
    try {
      const data = (await respuesta.json()) as { id?: string };
      if (typeof data?.id === 'string') msgId = data.id;
    } catch {
      // Resend puede responder sin JSON: el envío ya quedó confirmado.
    }
    return { enviado: true, ...(msgId ? { msgId } : {}) };
  }

  /** Registra el envío en `email_log` y la métrica `emails_total`. */
  private async registrarEnvio(params: {
    plantilla: string;
    destinatario: string;
    asunto: string;
    enviado: boolean;
    reservaId?: string;
    msgId?: string;
    error?: string;
  }): Promise<void> {
    // En modo eco no hay envío real: se registra como `en_cola` para que el
    // staging muestre qué se habría enviado, pero no se cuenta como métrica.
    const eco = this.devEcho;
    await this.store.logEmail({
      ...(params.reservaId ? { reserva_id: params.reservaId } : {}),
      plantilla_clave: params.plantilla,
      destinatario: params.destinatario,
      asunto: params.asunto,
      estado: params.enviado ? 'enviado' : eco ? 'en_cola' : 'fallido',
      ...(params.msgId ? { proveedor_msg_id: params.msgId } : {}),
      ...(params.error ? { error: params.error } : {}),
    });
    if (!eco) {
      this.metrics.getEmailsTotalCounter().inc({ resultado: params.enviado ? 'enviado' : 'error' });
    }
  }

  /**
   * Solicita un código OTP de 6 dígitos para el correo indicado.
   *
   * Reglas: cooldown de 60 s y máximo 5 solicitudes por hora y correo.
   * En modo `OTP_DEV_ECHO` no se envía correo y se devuelve `codigo_dev`.
   */
  async solicitar(
    emailInput: string,
    name: string,
    reservaId?: string,
  ): Promise<{
    expiresAt: string;
    cooldownSeconds: number;
    enviado: boolean;
    codigo_dev?: string;
  }> {
    this.asegurarHabilitado();
    const email = normalizarCorreo(emailInput);
    const ahora = Date.now();

    const ultimo = await this.store.findLatest(email);
    if (ultimo) {
      const transcurrido = ahora - ultimo.creado_en.getTime();
      if (transcurrido < COOLDOWN_MS) {
        const restante = Math.ceil((COOLDOWN_MS - transcurrido) / 1000);
        throw new DomainError(
          HttpStatus.TOO_MANY_REQUESTS,
          'OTP_COOLDOWN',
          `Espera ${restante} segundos antes de pedir otro código.`,
        );
      }
    }

    const recientes = await this.store.countSince(email, new Date(ahora - 60 * 60 * 1000));
    if (recientes >= MAX_REQUESTS_PER_HOUR) {
      throw new DomainError(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_LIMITE',
        'Demasiadas solicitudes de código para este correo. Intenta más tarde.',
      );
    }

    const codigo = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const expiresAt = new Date(ahora + OTP_TTL_MS);

    const registro = await this.store.saveOtp({
      correo: email,
      hash_codigo: this.hash(`${email}:${codigo}`),
      expira_en: expiresAt,
      intentos: 0,
      creado_en: new Date(),
    });

    const asunto = `${codigo} es tu código de verificación`;
    const templateId =
      this.config.get('resendTemplateOtp', { infer: true }) ?? 'email-verification';
    const expiraMinutos = String(OTP_TTL_MS / 60000);

    let resultado: { enviado: boolean; msgId?: string };
    try {
      resultado = await this.enviarCorreo({
        to: email,
        subject: asunto,
        templateId,
        variables: {
          NAME: name,
          CODE: codigo,
          EXPIRES_MINUTES: expiraMinutos,
          LOGO_URL: this.config.get('mailLogoUrl', { infer: true }) ?? '',
          YEAR: String(new Date().getFullYear()),
        },
      });
    } catch (error) {
      // Si falla el envío, elimina el OTP para permitir reintentar sin esperar
      // el cooldown.
      await this.store.delete(registro.id);
      await this.registrarEnvio({
        plantilla: 'otp',
        destinatario: email,
        asunto,
        enviado: false,
        ...(reservaId ? { reservaId } : {}),
        error: error instanceof Error ? error.message : 'Error desconocido',
      });
      throw error;
    }

    await this.registrarEnvio({
      plantilla: 'otp',
      destinatario: email,
      asunto,
      enviado: resultado.enviado,
      ...(reservaId ? { reservaId } : {}),
      ...(resultado.msgId ? { msgId: resultado.msgId } : {}),
    });

    return {
      expiresAt: expiresAt.toISOString(),
      cooldownSeconds: Math.ceil(COOLDOWN_MS / 1000),
      enviado: resultado.enviado,
      ...(this.devEcho ? { codigo_dev: codigo } : {}),
    };
  }

  /**
   * Verifica el código OTP. Si es correcto devuelve el token de verificación
   * (30 min, un solo uso) que certifica el correo.
   */
  async verificar(emailInput: string, codigo: string): Promise<{ verificationToken: string }> {
    this.asegurarHabilitado();
    const email = normalizarCorreo(emailInput);
    const registro = await this.store.findLatest(email);

    if (!registro || registro.consumido_en) {
      throw new DomainError(
        HttpStatus.BAD_REQUEST,
        'OTP_NO_VIGENTE',
        'No hay un código vigente para este correo.',
      );
    }
    if (registro.expira_en.getTime() < Date.now()) {
      throw new DomainError(
        HttpStatus.BAD_REQUEST,
        'OTP_EXPIRADO',
        'El código expiró. Solicita uno nuevo.',
      );
    }
    if (registro.intentos >= MAX_ATTEMPTS) {
      throw new DomainError(
        HttpStatus.BAD_REQUEST,
        'OTP_INTENTOS_EXCEDIDOS',
        'Demasiados intentos fallidos. Solicita un código nuevo.',
      );
    }

    if (!this.igualesSeguro(registro.hash_codigo, this.hash(`${email}:${codigo.trim()}`))) {
      await this.store.incrementAttempts(registro.id);
      throw new DomainError(HttpStatus.BAD_REQUEST, 'OTP_INVALIDO', 'El código no es correcto.');
    }

    await this.store.consume(registro.id);

    const token = randomBytes(32).toString('hex');
    await this.store.saveVerification({
      correo: email,
      hash_token: this.hash(token),
      expira_en: new Date(Date.now() + VERIFICATION_TTL_MS),
      creado_en: new Date(),
    });

    return { verificationToken: token };
  }

  /** Consume un token de verificación (valida vigencia y uso único). */
  async marcarVerificado(emailInput: string, token: string): Promise<void> {
    this.asegurarHabilitado();
    const email = normalizarCorreo(emailInput);
    const verificacion = await this.store.findVerification(this.hash(token), email);

    if (!verificacion || verificacion.usado_en) {
      throw new DomainError(
        HttpStatus.BAD_REQUEST,
        'OTP_VERIFICACION_INVALIDA',
        'La verificación no es válida o ya fue usada.',
      );
    }
    if (verificacion.expira_en.getTime() < Date.now()) {
      throw new DomainError(
        HttpStatus.BAD_REQUEST,
        'OTP_VERIFICACION_EXPIRADA',
        'La verificación expiró. Verifica tu correo de nuevo.',
      );
    }

    await this.store.markVerificationUsed(verificacion.id);
  }

  /** Envía el voucher por correo al titular verificado. */
  async enviarVoucher(data: SendVoucherRequest): Promise<void> {
    this.asegurarHabilitado();
    const email = normalizarCorreo(data.to);
    const asunto = `Tu voucher ${data.voucherCode} - ${data.tourName}`;
    const templateId =
      this.config.get('resendTemplateVoucher', { infer: true }) ?? 'booking-confirmation';

    let resultado: { enviado: boolean; msgId?: string };
    try {
      resultado = await this.enviarCorreo({
        to: email,
        subject: asunto,
        templateId,
        variables: {
          CUSTOMER_NAME: data.customerName,
          VOUCHER_CODE: data.voucherCode,
          TOUR_NAME: data.tourName,
          TOUR_DATE: data.tourDate,
          MEETING_TIME: data.meetingTime,
          MEETING_POINT: data.meetingPoint,
          PASSENGERS: data.passengers,
          TOTAL: data.total,
          PAID: data.paid,
          BALANCE: data.balance,
          STATUS: data.status,
          VOUCHER_URL: data.voucherUrl,
          LOGO_URL: this.config.get('mailLogoUrl', { infer: true }) ?? '',
          SUPPORT_WHATSAPP: (this.config.get('supportWhatsapp', { infer: true }) ?? '').replace(
            /\D/g,
            '',
          ),
          SUPPORT_WHATSAPP_DISPLAY: this.config.get('supportWhatsapp', { infer: true }) ?? '',
          YEAR: String(new Date().getFullYear()),
        },
        ...(data.pdf
          ? {
              attachments: [
                {
                  filename: `voucher-${data.voucherCode}.pdf`,
                  content: data.pdf.toString('base64'),
                },
              ],
            }
          : {}),
      });
    } catch (error) {
      await this.registrarEnvio({
        plantilla: 'voucher',
        destinatario: email,
        asunto,
        enviado: false,
        ...(data.reservaId ? { reservaId: data.reservaId } : {}),
        error: error instanceof Error ? error.message : 'Error desconocido',
      });
      throw error;
    }

    await this.registrarEnvio({
      plantilla: 'voucher',
      destinatario: email,
      asunto,
      enviado: resultado.enviado,
      ...(data.reservaId ? { reservaId: data.reservaId } : {}),
      ...(resultado.msgId ? { msgId: resultado.msgId } : {}),
    });
  }
}
