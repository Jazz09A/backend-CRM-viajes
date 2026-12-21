export interface AppConfig {
  port: number;
  corsOrigins: string[];
  dbDriver: 'sqlite' | 'postgres';
  dbSqlitePath: string;
  databaseUrl?: string;
  jwtSecret: string;
  jwtAccessTtl: string;
  jwtRefreshTtlDays: number;
  dataEncryptionKey?: string;
  dataIndexHmacKey?: string;
  nodeEnv: string;
  storageDriver: 'local' | 's3';
  storageLocalDir: string;
  s3Endpoint?: string;
  s3Region?: string;
  s3Bucket?: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  s3ForcePathStyle?: string;
  signedUrlTtlSeconds: number;
  publicAppUrl: string;
  /** Origen público del propio API (URLs firmadas de archivos/vouchers). */
  publicApiUrl: string;
  /**
   * SameSite de la cookie de refresh: `lax` (mismo sitio) o `none`
   * (frontend y API en dominios distintos; exige `Secure`).
   */
  cookieSameSite: 'lax' | 'strict' | 'none';
  fileSigningSecret: string;
  metricsEnabled?: boolean;
  // ── Correo transaccional (OTP y vouchers vía Resend) ────────────────────
  // Opcionales: los consumidores aplican sus propios fallbacks (así un
  // AppConfig parcial, como el de las pruebas, sigue siendo válido).
  /** Clave de la API de Resend. Sin ella (y fuera de producción) el correo
   *  entra en modo eco: no envía y el OTP viaja en la respuesta. */
  resendApiKey?: string;
  /** Remitente verificado, p.ej. `Escapate Tours <reservas@dominio.com>`. */
  mailFrom?: string;
  /** Logo del correo (URL absoluta pública). */
  mailLogoUrl?: string;
  /** WhatsApp de soporte mostrado en el voucher (con o sin formato). */
  supportWhatsapp?: string;
  /** Secreto HMAC de los códigos OTP. Si falta se deriva de JWT_SECRET. */
  otpSecret?: string;
  /** Activa OTP y envíos por correo; vacío usa el default por entorno. */
  correoHabilitado?: boolean;
  /** Modo eco explícito: devuelve `codigo_dev` sin enviar correo. */
  otpDevEcho?: boolean;
  /** Alias/id del template de Resend para la verificación del correo. */
  resendTemplateOtp?: string;
  /** Alias/id del template de Resend para el voucher. */
  resendTemplateVoucher?: string;
  /** Vigencia (días) del enlace de descarga del voucher enviado por correo. */
  voucherEmailLinkTtlDays?: number;
  /** Dominio del correo corporativo generado para los usuarios del panel. */
  correoDominio?: string;
  /**
   * Feature flags de la migración Clean Architecture (`CA_*`).
   * Clave = nombre de la env sin prefijo (`CA_UC_RESERVAS_CREAR` →
   * `caFlags.UC_RESERVAS_CREAR`). Ausente = camino legacy.
   */
  caFlags: Record<string, boolean>;
}

export function loadConfig(): AppConfig {
  const dbDriver = (process.env.DB_DRIVER ?? 'sqlite') as AppConfig['dbDriver'];
  if (dbDriver !== 'sqlite' && dbDriver !== 'postgres') {
    throw new Error(`DB_DRIVER inválido: ${dbDriver} (usa sqlite|postgres)`);
  }
  if (dbDriver === 'postgres' && !process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL es obligatorio cuando DB_DRIVER=postgres');
  }
  const storageDriver = (process.env.STORAGE_DRIVER ?? 'local') as AppConfig['storageDriver'];
  if (storageDriver !== 'local' && storageDriver !== 's3') {
    throw new Error(`STORAGE_DRIVER inválido: ${storageDriver} (usa local|s3)`);
  }
  if (storageDriver === 's3' && !process.env.S3_BUCKET) {
    throw new Error('S3_BUCKET es obligatorio cuando STORAGE_DRIVER=s3');
  }
  const publicAppUrl = process.env.PUBLIC_APP_URL ?? 'http://localhost:8080';
  const publicApiUrl = (process.env.PUBLIC_API_URL ?? 'http://localhost:3001')
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/i, '');
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const caFlags = (() => {
    const flags: Record<string, boolean> = {};
    for (const [clave, valor] of Object.entries(process.env)) {
      const normalizado = valor?.trim().toLowerCase();
      if (clave.startsWith('CA_') && (normalizado === '1' || normalizado === 'true')) {
        flags[clave.slice(3)] = true;
      }
    }
    return flags;
  })();
  const correoHabilitado = (() => {
    const valor = process.env.CORREO_HABILITADO?.trim().toLowerCase();
    if (!valor) return nodeEnv !== 'production';
    if (valor === 'true') return true;
    if (valor === 'false') return false;
    throw new Error(`CORREO_HABILITADO inválido: ${valor} (usa true|false)`);
  })();
  return {
    port: Number(process.env.PORT ?? 3001),
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:8080')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    dbDriver,
    dbSqlitePath: process.env.DB_SQLITE_PATH ?? './data/dev.sqlite',
    databaseUrl: process.env.DATABASE_URL,
    jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-cambiar',
    jwtAccessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    jwtRefreshTtlDays: Number(process.env.JWT_REFRESH_TTL_DAYS ?? 30),
    dataEncryptionKey: process.env.DATA_ENCRYPTION_KEY,
    dataIndexHmacKey: process.env.DATA_INDEX_HMAC_KEY,
    nodeEnv,
    storageDriver,
    storageLocalDir: process.env.STORAGE_LOCAL_DIR ?? './data/storage',
    s3Endpoint: process.env.S3_ENDPOINT,
    s3Region: process.env.S3_REGION ?? 'us-east-1',
    s3Bucket: process.env.S3_BUCKET,
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID,
    s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    s3ForcePathStyle: process.env.S3_FORCE_PATH_STYLE,
    signedUrlTtlSeconds: Number(process.env.SIGNED_URL_TTL_SECONDS ?? 300),
    publicAppUrl,
    publicApiUrl,
    cookieSameSite: (() => {
      const v = (process.env.COOKIE_SAMESITE ?? 'lax').toLowerCase();
      if (v !== 'lax' && v !== 'strict' && v !== 'none') {
        throw new Error(`COOKIE_SAMESITE inválido: ${v} (usa lax|strict|none)`);
      }
      return v as 'lax' | 'strict' | 'none';
    })(),
    fileSigningSecret: process.env.FILE_SIGNING_SECRET ?? 'dev-file-secret-cambiar',
    metricsEnabled: process.env.METRICS_ENABLED !== 'false',
    correoHabilitado,
    resendApiKey: process.env.RESEND_API_KEY,
    mailFrom: process.env.MAIL_FROM,
    mailLogoUrl: process.env.MAIL_LOGO_URL ?? `${publicAppUrl}/logo-escapate.png`,
    supportWhatsapp: process.env.SUPPORT_WHATSAPP ?? '+58 412 1234567',
    otpSecret: process.env.OTP_SECRET,
    otpDevEcho: process.env.OTP_DEV_ECHO === 'true',
    resendTemplateOtp: process.env.RESEND_TEMPLATE_OTP ?? 'email-verification',
    resendTemplateVoucher: process.env.RESEND_TEMPLATE_VOUCHER ?? 'booking-confirmation',
    voucherEmailLinkTtlDays: Number(process.env.VOUCHER_EMAIL_LINK_TTL_DAYS ?? 30),
    correoDominio: process.env.CORREO_DOMINIO ?? 'escapatetour.app',
    caFlags,
  };
}
