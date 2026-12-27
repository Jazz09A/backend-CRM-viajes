export const CORREO_PORT = 'CORREO_PORT';

export interface CorreoAdjunto {
  filename: string;
  /** Contenido del adjunto en base64. */
  content: string;
}

export interface EnvioCorreo {
  to: string;
  subject: string;
  /** Alias o id del template publicado en el proveedor. */
  templateId: string;
  /** Variables del template (nombres case-sensitive, UPPER_SNAKE). */
  variables: Record<string, string>;
  attachments?: CorreoAdjunto[];
}

export interface ResultadoEnvio {
  enviado: boolean;
  /** Id del mensaje del proveedor (`proveedor_msg_id` en `email_log`). */
  msgId?: string;
}

export interface CorreoPort {
  enviar(envio: EnvioCorreo): Promise<ResultadoEnvio>;
}
