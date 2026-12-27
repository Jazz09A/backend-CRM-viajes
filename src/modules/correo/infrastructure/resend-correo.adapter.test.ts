import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/configuration';
import { DomainError } from '../../../common/errors';
import { ResendCorreoAdapter } from './resend-correo.adapter';
import type { EnvioCorreo } from '../application/ports';

const configCon = (valores: Record<string, unknown>) =>
  ({ get: (clave: string) => valores[clave] }) as unknown as ConfigService<AppConfig, true>;

const envio: EnvioCorreo = {
  to: 'titular@example.com',
  subject: 'Tu voucher',
  templateId: 'booking-confirmation',
  variables: { CUSTOMER_NAME: 'Ana' },
};

const fetchCon = (responder: () => Promise<Response>) => {
  const llamadas: { url: string; init: RequestInit }[] = [];
  (globalThis as { fetch: typeof fetch }).fetch = (async (url: string, init: RequestInit) => {
    llamadas.push({ url, init });
    return responder();
  }) as typeof fetch;
  return llamadas;
};

const respuestaOk = () =>
  Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'msg_1' }) } as unknown as Response);

describe('ResendCorreoAdapter', () => {
  it('envía el correo al endpoint de Resend con el contrato esperado', async () => {
    const llamadas = fetchCon(respuestaOk);
    const adapter = new ResendCorreoAdapter(
      configCon({ resendApiKey: 're_test', mailFrom: 'Escápate <r@x.com>' }),
    );

    const res = await adapter.enviar(envio);

    assert.equal(res.enviado, true);
    assert.equal(res.msgId, 'msg_1');
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].url, 'https://api.resend.com/emails');
    const headers = llamadas[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer re_test');
    const body = JSON.parse(llamadas[0].init.body as string);
    assert.equal(body.from, 'Escápate <r@x.com>');
    assert.deepEqual(body.to, ['titular@example.com']);
    assert.equal(body.template.id, 'booking-confirmation');
    assert.deepEqual(body.template.variables, { CUSTOMER_NAME: 'Ana' });
  });

  it('incluye adjuntos cuando el envío los trae', async () => {
    const llamadas = fetchCon(respuestaOk);
    const adapter = new ResendCorreoAdapter(configCon({ resendApiKey: 're', mailFrom: 'a@b.c' }));

    await adapter.enviar({ ...envio, attachments: [{ filename: 'v.pdf', content: 'YmFzZTY0' }] });

    const body = JSON.parse(llamadas[0].init.body as string);
    assert.deepEqual(body.attachments, [{ filename: 'v.pdf', content: 'YmFzZTY0' }]);
  });

  it('falla con CORREO_NO_CONFIGURADO sin clave o remitente', async () => {
    const llamadas = fetchCon(respuestaOk);
    const adapter = new ResendCorreoAdapter(configCon({}));

    await assert.rejects(
      adapter.enviar(envio),
      (e) => e instanceof DomainError && e.codigo === 'CORREO_NO_CONFIGURADO',
    );
    assert.equal(llamadas.length, 0);
  });

  it('mapea un fallo HTTP a CORREO_NO_ENVIADO', async () => {
    fetchCon(() => Promise.resolve({ ok: false, status: 500 } as Response));
    const adapter = new ResendCorreoAdapter(configCon({ resendApiKey: 're', mailFrom: 'a@b.c' }));

    await assert.rejects(
      adapter.enviar(envio),
      (e) => e instanceof DomainError && e.codigo === 'CORREO_NO_ENVIADO',
    );
  });

  it('tolera una respuesta OK sin JSON sin perder el msgId', async () => {
    fetchCon(() =>
      Promise.resolve({ ok: true, status: 200, json: async () => { throw new Error('no json'); } } as unknown as Response),
    );
    const adapter = new ResendCorreoAdapter(configCon({ resendApiKey: 're', mailFrom: 'a@b.c' }));

    const res = await adapter.enviar(envio);

    assert.equal(res.enviado, true);
    assert.equal(res.msgId, undefined);
  });
});
