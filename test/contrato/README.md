# Tests de contrato (CA-009)

Red de seguridad de la migración Clean Architecture: caracterizan el
comportamiento **observable** (HTTP, JSON, filas en BD, eventos outbox) de los
flujos críticos antes de extraer casos de uso de los god classes.

## Cómo corren

```bash
pnpm test:contrato   # node -r ts-node/register/transpile-only --test test/contrato/*.test.ts
```

Corren con **ts-node**, no con `pnpm test` (tsx): tsx no emite
`emitDecoratorMetadata` y la inyección de dependencias de Nest falla al
levantar la app. `pnpm test` sigue intacto para los tests unitarios de `src/`.

`helpers.ts` levanta `AppModule` completo sobre SQLite `:memory:` (misma
config que main.ts: prefijo `api/v1`, ValidationPipe, ProblemDetailsFilter)
y expone `fastify.inject` — sin puerto, sin CORS ni métricas.

## Flujos cubiertos

- `flujo-reserva.test.ts`: alta por admin (`POST /adminfx/reservas`), registro
  público completo (iniciar → titular → OTP → pasos → resumen → confirmar),
  firma (términos, trazos, outbox) y reporte de pago del cliente — incluye
  casos negativos (401/403/404/409/422) e idempotencia.
- Segunda app booteada con `reporte_pago_cliente=false` para el 403 del flag
  (el mapa de config se cachea 30 s por proceso).

## Clasificación de tests existentes (CA-009)

- **Contrato a nivel servicio** (usan `DataSource` real + entidades):
  `adminfx.*` (crear-reserva, confirmar-reserva, pagos-tope, precio, cenas,
  fechas, duplicar), `reservas/reserva-state-machine-edge`,
  `reservas/reserva-hold-registro`, `publico.respuestas`,
  `publico.herencia-correo`, `cupos.test`, `exportaciones.*`, `setup.test`,
  `auth.service`, `usuarios.service`, `auditoria.service`,
  `catalogo/documento`.
- **Unitarios** (sin BD): `reservas/domain`, `reservas/progreso`,
  `common/*`, `config/configuration`, `correo/otp.service`,
  `serializacion/serializers`, `pagos/comprobante-template`,
  `vouchers/*`, `archivos/storage/*`, `publico.firma-voucher`,
  `configuracion/tiempos-reserva`.
