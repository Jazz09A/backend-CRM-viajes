import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/configuration';
import { DomainError } from '../../../common/errors';
import type { CorreoPort, EnvioCorreo, ResultadoEnvio } from '../application/ports';

const RESEND_API_URL = 'https://api.resend.com/emails';

/** Adaptador Resend (vía HTTP, sin SDK): única pieza que habla con el proveedor. */
@Injectable()
export class ResendCorreoAdapter implements CorreoPort {
  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  async enviar(envio: EnvioCorreo): Promise<ResultadoEnvio> {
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
}
