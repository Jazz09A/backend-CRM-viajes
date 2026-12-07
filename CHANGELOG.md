# Changelog

Todos los cambios notables de este proyecto se documentan en este archivo.
El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y este proyecto adhiere a [Versionado Semántico](https://semver.org/lang/es/).

## [1.1.0] - 2026-12-07

### Añadido

- OTP de verificación del correo del titular (6 dígitos, HMAC-SHA256,
  TTL 10 min, cooldown 60 s, máximo 5 intentos y 5 solicitudes/hora).
- Envío del voucher PDF por Resend al correo verificado, usando los
  templates publicados `email-verification` y `booking-confirmation`
  (`template.id` + `template.variables`).
- Tablas `email_otp` y `email_verificacion`; columnas `correo_verificado`
  y `correo_verificado_en` en `reserva`.
- `GET /public/voucher/:id/descarga-email?exp=&sig=` — enlace de descarga
  firmado con HMAC de larga duración para el botón del correo.
- Registro de envíos en `email_log` y métrica `emails_total`.
- `OTP_DEV_ECHO` para probar el flujo sin Resend (dev/staging).
- Variables de entorno nuevas: `RESEND_API_KEY`, `MAIL_FROM`,
  `MAIL_LOGO_URL`, `SUPPORT_WHATSAPP`, `OTP_SECRET`, `OTP_DEV_ECHO`,
  `RESEND_TEMPLATE_OTP`, `RESEND_TEMPLATE_VOUCHER`,
  `VOUCHER_EMAIL_LINK_TTL_DAYS`.

### Cambiado

- El paso `titular` del registro público exige correo verificado
  (`422 CORREO_NO_VERIFICADO`); cambiar el correo reinicia la
  verificación.

## [1.0.0] - 2026-11-23

Primera versión estable de la API de Escapate Tours.

### Añadido

- API NestJS + Fastify con TypeScript: reservas, pagos, salidas, tours,
  clientes, reportes y configuración.
- Onboarding del primer administrador (`GET/POST /api/v1/setup/estado|iniciar`)
  con claim atómico y sesión inmediata.
- Autenticación JWT (access en memoria del cliente + refresh por cookie
  HttpOnly), roles/permisos y auditoría.
- Catálogo de tours por documento con importador CLI
  (`importar-escapate`).
- Vouchers PDF generados con Playwright (worker + outbox), exportaciones
  XLSX asincrónicas y almacenamiento de archivos con URLs firmadas.
- Soporte SQLite (dev) y PostgreSQL/Neon (producción) con migraciones
  versionadas.
- Marca Escapate Tours en voucher, exportaciones y seeds.

### Corregido

- Onboarding: upsert de `configuracion` para no chocar con las claves
  `agencia_*` que ya crea el seed (500 ERROR_INTERNO).
