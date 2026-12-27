# Arquitectura del backend

NestJS + TypeORM + Fastify migrado a Clean Architecture pragmática
(plan de migración CA-001…CA-604; grafo vivo en
`docs/architecture/dependencias-baseline.json`, regenerable con
`pnpm deps:baseline`). Las reglas de dependencia están ejecutadas por
`pnpm depcruiser` en CI — este documento es la explicación, no la
fuente de verdad.

## Capas

```
modules/<x>/
  <x>.controller.ts   # presentación: parsea → delega → devuelve
  <x>.dto.ts          # contratos HTTP (zod/class-validator)
  <x>.service.ts      # orquestación legacy (camino flag-off)
  application/
    ports.ts          # tokens DI + interfaces de puertos
    <caso-de-uso>.ts  # UC puro: orquesta puertos + domain, sin Nest/ORM
    testing/fakes.ts  # fakes de los puertos (tests sin BD ni TestingModule)
  domain/             # lógica pura (solo reservas hoy)
  infrastructure/
    typeorm-*.ts      # adaptadores: implementan los puertos con SQL/TypeORM
    *.legacy.ts       # caminos pre-migración tras flags CA_*
common/               # puertos y utilidades compartidas (errores, reloj,
                      # outbox, crypto); infrastructure/ = adaptadores globales
database/             # entidades, migraciones, seeds (capa más baja)
scripts/              # CLI fuera de capas (pueden importar modules/)
```

## Reglas de dependencia (gate: `pnpm depcruiser`)

| Regla | Significado |
|---|---|
| `dominio-puro` | `domain/` solo importa `common/` y sí mismo: cero Nest, ORM, BD |
| `aplicacion-pura` | `application/` sin `typeorm`/`@nestjs`/`infrastructure/`; los tipos de `database/entities` se usan como DTO compartido (decisión CA-201) |
| `controllers-sin-orm` | `*.controller.ts` no importa `typeorm` ni `database/` |
| `common-sin-modules` | `common/` no importa `modules/` |
| `database-sin-modules` | `database/` no importa `modules/` |
| `common-sin-database` | `common/` no importa `database/` (outbox resuelve la entidad por nombre) |
| `sin-ciclos` | cero ciclos de imports entre archivos |

Complementos de CI: `pnpm lint`, coverage ≥80 % (`COV_MIN`), ratchet de god
classes (`adminfx.service.ts` ≤3121, `publico.service.ts` ≤1999 líneas) y
`pnpm audit:controllers` (mismo checklist que CA-502: sin ORM, auth
declarada, tamaño).

## Puertos y composition root

Los enlaces puerto → adaptador viven en una sección visible al inicio de
`providers` de cada `*.module.ts`:

```ts
providers: [
  MiService,

  // Enlace puerto → adaptador (composition root)
  { provide: MI_PUERTO, useClass: TypeOrmMiAdaptador },

  // Casos de uso
  { provide: MiUC, useFactory: (gw) => new MiUC(gw), inject: [MI_PUERTO] },
],
```

Puertos globales (módulo `@Global`): `RELOJ` → `SystemClock`,
`OUTBOX_PORT` → `TypeOrmOutboxPublisher` (+ `OutboxLegacy` flag-off),
`APP_LOG` → `LogsService`.

## Feature flags `CA_*`

Cada vertical migrada conserva su camino legacy tras un flag de entorno:

- `caFlags.*` en `config/configuration.ts`, variables `CA_*` inyectadas por
  `cd-backend.yml` (GitHub vars → `.env.prod` → Koyeb).
- Flag ausente → camino legacy (`*.legacy.ts` / service). `=1` → puerto.
- **No retirarlos sin decisión del equipo**: son el rollback gradual de la
  migración (CA-603 documentó conservarlos).

## Cómo añadir un caso de uso

1. `application/<mi-uc>.ts` — clase pura que recibe puertos por constructor;
   errores con `DomainError` (el filtro problem-details los traduce).
2. Si necesita persistencia: método nuevo en el puerto de
   `application/ports.ts` + implementación en `infrastructure/typeorm-*`
   (SQL con `ph()` posicionales, nunca interpolación).
3. Fake del puerto en `application/testing/fakes.ts` y test del UC sin BD
   (`*.test.ts` junto al UC — no se usa `TestingModule`).
4. Enlace en `*.module.ts` bajo `Casos de uso` (factory con `inject:` de
   tokens) y dispatch flag→UC en el service/controller correspondiente.
