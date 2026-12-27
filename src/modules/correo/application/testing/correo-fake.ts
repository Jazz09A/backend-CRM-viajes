import type { CorreoPort, EnvioCorreo, ResultadoEnvio } from '../ports';

export class CorreoFake implements CorreoPort {
  envios: EnvioCorreo[] = [];
  resultado: ResultadoEnvio = { enviado: true, msgId: 'fake-msg-1' };
  error?: Error;

  enviar(envio: EnvioCorreo): Promise<ResultadoEnvio> {
    if (this.error) return Promise.reject(this.error);
    this.envios.push(envio);
    return Promise.resolve(this.resultado);
  }
}
