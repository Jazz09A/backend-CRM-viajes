# Changelog

Todos los cambios notables de este proyecto se documentan en este archivo.
El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/)
y este proyecto adhiere a [Versionado Semántico](https://semver.org/lang/es/).

## [1.6.1](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.6.0...v1.6.1) (2026-12-28)


### Bug Fixes

* **docker:** cmd apunta al CLI movido a dist/scripts (CA-318) ([#133](https://github.com/Jazz09A/backend-CRM-viajes/issues/133)) ([1841343](https://github.com/Jazz09A/backend-CRM-viajes/commit/184134332c409144913ca9b06a762057b842a2eb))
* **reservas:** re-validar datos completos de pasajeros en todas las compuertas ([191264c](https://github.com/Jazz09A/backend-CRM-viajes/commit/191264c65b42182521f77a9f3b4afd3f96706adf))
* **reservas:** re-validar datos completos de pasajeros en todas las compuertas ([0c483b6](https://github.com/Jazz09A/backend-CRM-viajes/commit/0c483b67aab186f57c10e6f042290653997d2883))
* **vouchers:** lanzar Chromium en single-process + marcador de arranque ([#117](https://github.com/Jazz09A/backend-CRM-viajes/issues/117)) ([255a788](https://github.com/Jazz09A/backend-CRM-viajes/commit/255a78858bbabe4cb9928d43f92d90b048cb1a37))
* **vouchers:** revertir single-process y acotar generarPdf a 30 s ([#118](https://github.com/Jazz09A/backend-CRM-viajes/issues/118)) ([9230342](https://github.com/Jazz09A/backend-CRM-viajes/commit/923034206f3ab12abee7d5fb65ecb182e380d5c6))


### Performance Improvements

* **vouchers:** reutilizar Chromium como singleton en generación de PDF ([#115](https://github.com/Jazz09A/backend-CRM-viajes/issues/115)) ([474d80f](https://github.com/Jazz09A/backend-CRM-viajes/commit/474d80f38448d35ba09ce90b41b0abb8a1a81fc0))

## [1.6.0](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.5.0...v1.6.0) (2026-12-14)


### Features

* **precios:** cobro por pareja con desglose nominal ([a933dd0](https://github.com/Jazz09A/backend-CRM-viajes/commit/a933dd0f9adc0a72f1755de4a465f089e726cf62))
* **precios:** cobro por pareja con desglose nominal y agrupación automática ([7e78e26](https://github.com/Jazz09A/backend-CRM-viajes/commit/7e78e26b0b378bdba3d152f107f83f0362f34670))


### Bug Fixes

* **fechas:** heredar unidad_precio del tour y permitir cambio por salida ([297c776](https://github.com/Jazz09A/backend-CRM-viajes/commit/297c7766a357d8a555aabe2017d715507e882a83))
* **fechas:** unidad_precio por salida (herencia del tour + edición) ([df0360d](https://github.com/Jazz09A/backend-CRM-viajes/commit/df0360d9a78d618db4f1f357ec81785324e02ce4))
* **reportes:** parametrizar filtros de fecha en ocupación ([ed85fd6](https://github.com/Jazz09A/backend-CRM-viajes/commit/ed85fd6b22ba14abfbcc13f1670c9d59fdfec97b))
* **reportes:** parametrizar filtros de fecha en ocupación (CA-001) ([ea3fd0b](https://github.com/Jazz09A/backend-CRM-viajes/commit/ea3fd0b7bf5aaabeac2f7463240da8d426181b30))

## [1.5.0](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.4.0...v1.5.0) (2026-12-14)


### Features

* **catalogo:** duplicación profunda de tours vía documento con overrides ([8dea949](https://github.com/Jazz09A/backend-CRM-viajes/commit/8dea949559420baebbaab8acf0d13d71f51cb118))
* **catalogo:** duplicación profunda de tours vía documento con overrides ([321c7e7](https://github.com/Jazz09A/backend-CRM-viajes/commit/321c7e78987df4f1c66bebc9e4bf56d36245a32b))
* **catalogo:** régimen de comidas explícito y limpieza genérica de campos ([5d1bd67](https://github.com/Jazz09A/backend-CRM-viajes/commit/5d1bd67232c4280f5cc52b1cc66655f0c03322b0))
* **catalogo:** régimen de comidas explícito y limpieza genérica de campos ([3c075f0](https://github.com/Jazz09A/backend-CRM-viajes/commit/3c075f0b8d54738056fe3ac6cb8307d5f6ad52fb))
* **tours:** cenas de viaje sólo para tours full day ([1ae6911](https://github.com/Jazz09A/backend-CRM-viajes/commit/1ae6911e8e8abcae5fa00cec4c624f5090c647ab))
* **tours:** cenas de viaje sólo para tours full day ([a47a402](https://github.com/Jazz09A/backend-CRM-viajes/commit/a47a402a4c6d45069d75c2056a86ddede536fdb9))
* **tours:** comidas por día en multi día y fin de semana ([cb6c01b](https://github.com/Jazz09A/backend-CRM-viajes/commit/cb6c01b29239f2b942ab7d5933c564a4ee618cc8))
* **tours:** comidas por día en multi día y fin de semana ([779bdf8](https://github.com/Jazz09A/backend-CRM-viajes/commit/779bdf8807a973944619030d180329c284d2d9fe))
* **tours:** desayuno del full day como campo de comida ([e6a0903](https://github.com/Jazz09A/backend-CRM-viajes/commit/e6a09039addde6e079a0c917e611efd714597762))
* **tours:** desayuno del full day como campo de comida y fusión del legado ([2f207a3](https://github.com/Jazz09A/backend-CRM-viajes/commit/2f207a3af6f9a31ae41dffa1cc9ef50d027d568e))
* **vouchers:** envía el voucher al confirmar la reserva ([3967b14](https://github.com/Jazz09A/backend-CRM-viajes/commit/3967b1485f080905984a90a4d822d78cc4bc0c2a))
* **vouchers:** envía el voucher al confirmar la reserva ([7ef5cc2](https://github.com/Jazz09A/backend-CRM-viajes/commit/7ef5cc24314c17099ae449c3be003ebd12634b29))
* **vouchers:** promueve envío inmediato del voucher a producción ([0bf7d9c](https://github.com/Jazz09A/backend-CRM-viajes/commit/0bf7d9cc4f09db0de388a663382be64f84c2a211))
* **vouchers:** selecciones del pasajero agrupadas por día ([1aa4e92](https://github.com/Jazz09A/backend-CRM-viajes/commit/1aa4e92536953671a054a88e321bc3a8facbc42c))
* **vouchers:** selecciones del pasajero agrupadas por día en el voucher ([bf58a39](https://github.com/Jazz09A/backend-CRM-viajes/commit/bf58a39c9df3abf44026f057aa477a0bd44e8346))


### Bug Fixes

* **adminfx:** aplica el estado y la matriz de tarifas al guardar salidas ([e70ab37](https://github.com/Jazz09A/backend-CRM-viajes/commit/e70ab3730ddeb75e13f98c7df950f5fc2851da08))
* **adminfx:** aplica el estado y la matriz de tarifas al guardar salidas ([7421d28](https://github.com/Jazz09A/backend-CRM-viajes/commit/7421d28c91fcd61de4433acab7d0be1bc7d40b15))
* **importador:** el --dry-run ya no escribe en la base ([d2279ef](https://github.com/Jazz09A/backend-CRM-viajes/commit/d2279ef8cc233ad7b17614d754ee143d30ee3863))
* **publico:** detalles de error con pasajero_ref separado y rechazo de refs ajenas ([c20c323](https://github.com/Jazz09A/backend-CRM-viajes/commit/c20c3233f4c6491b8f594584f83248f3010ccbc9))
* **publico:** errores de paso con pasajero_ref y rechazo de respuestas ajenas ([204762a](https://github.com/Jazz09A/backend-CRM-viajes/commit/204762af8a2ac73ecfd13e2267cbbe98089c1974))
* **publico:** no pisar respuestas del formulario al guardar acompañantes ([a7957b2](https://github.com/Jazz09A/backend-CRM-viajes/commit/a7957b2ef0efced6a253acf57fa5b44a51e34c49))
* **publico:** no pisar respuestas del formulario al guardar acompañantes ([5e6c983](https://github.com/Jazz09A/backend-CRM-viajes/commit/5e6c9838999d0877d41bc098c5dbd807c9d747bf))
* **tours:** cenas de viaje para fin de semana y multi día ([1bf17bd](https://github.com/Jazz09A/backend-CRM-viajes/commit/1bf17bd5a0aea608aedf6eecb7d657a5238c876c))
* **tours:** cenas de viaje para fin de semana y multi día ([25b0df5](https://github.com/Jazz09A/backend-CRM-viajes/commit/25b0df5e4fbd112bec700480c1ea0bcadc242190))
* **tours:** quita almuerzo y sabor de empanada cuando hay comidas por día ([48055dc](https://github.com/Jazz09A/backend-CRM-viajes/commit/48055dc690f68807b0046cb5cc8eb294a594e500))


### Performance Improvements

* **adminfx:** elimina N+1 con precargas batch y caché TTL ([9c4db75](https://github.com/Jazz09A/backend-CRM-viajes/commit/9c4db754a73c9a6ffae2d9c5961c43ceace1b7fd))
* **adminfx:** elimina N+1 con precargas batch y caché TTL ([11ea8c2](https://github.com/Jazz09A/backend-CRM-viajes/commit/11ea8c25021daf1bad0fca2af3103e501183300e))

## [1.4.0](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.3.0...v1.4.0) (2026-12-10)


### Features

* **usuarios:** alta con correo corporativo y contraseña temporal obligatoria ([7b6c079](https://github.com/Jazz09A/backend-CRM-viajes/commit/7b6c07994a5f03b35ab24d3378fb5d82830f38ca))
* **usuarios:** correo corporativo + contraseña temporal con cambio obligatorio ([ace1136](https://github.com/Jazz09A/backend-CRM-viajes/commit/ace1136c97cc4e10d158825466b5e1c4a818c37e))


### Bug Fixes

* **adminfx:** exportar UsuariosService (DI en staging) ([a093968](https://github.com/Jazz09A/backend-CRM-viajes/commit/a0939684dc1ac3bbc904fa404e929c2efeafa97a))
* **adminfx:** exportar UsuariosService para resolver dependencias ([fe751d2](https://github.com/Jazz09A/backend-CRM-viajes/commit/fe751d20c09cec3102f1035123915141f5631863))

## [1.3.0](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.2.0...v1.3.0) (2026-12-09)


### Features

* **vouchers:** separa total del viaje, abonado y saldo por pagar ([770a505](https://github.com/Jazz09A/backend-CRM-viajes/commit/770a505627f07c8e06b46c025b4b8e20dc8efa2a))
* **vouchers:** separa total del viaje, abonado y saldo por pagar ([54eafde](https://github.com/Jazz09A/backend-CRM-viajes/commit/54eafde83b80726259b4b9c181e0fa327c40ce01))


### Bug Fixes

* **deploy:** script prepare tolerante cuando husky no está instalado ([6550d89](https://github.com/Jazz09A/backend-CRM-viajes/commit/6550d896387e9e626ffd207d80154f225bb88ff6))
* **deploy:** script prepare tolerante cuando husky no está instalado ([a968d27](https://github.com/Jazz09A/backend-CRM-viajes/commit/a968d27239c2e13df26b922b6c37d8ab99709b54))

## [1.2.0](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.1.0...v1.2.0) (2026-12-08)


### Features

* **adminfx:** paginación keyset, búsquedas y alerta de cumpleaños ([edafec5](https://github.com/Jazz09A/backend-CRM-viajes/commit/edafec5fec543afd0564ed80a7353d5c1f356274))
* **auditoria:** endpoint de logs de correo para monitoreo (solo superadmin) ([fdb3127](https://github.com/Jazz09A/backend-CRM-viajes/commit/fdb3127767ef820a4a4732b191188a586221e7b3))
* **auditoria:** logs internos de errores y warnings ([598f80b](https://github.com/Jazz09A/backend-CRM-viajes/commit/598f80b047b144e9e09a153558e0332a9e919d80))
* **auditoria:** registra errores y warnings internos en app_log ([d261188](https://github.com/Jazz09A/backend-CRM-viajes/commit/d261188122487e4cc468dd9c8aea77c5d6dc078a))
* **backend:** configuración editable de hold, enlace y WhatsApp; RESERVA_EXPIRADA; validarHold en publico/reservas; whatsappAgencia helper; guardarOpcional; normalizarWhatsapp ([05683e5](https://github.com/Jazz09A/backend-CRM-viajes/commit/05683e5c908c3441c824adfb7576332deed5d01a))
* **correo:** agrega flag para desactivar OTP y envíos ([e194e0d](https://github.com/Jazz09A/backend-CRM-viajes/commit/e194e0dda448f965bcbea52ab71cb8c4000ccaea))
* **correo:** enlazar email_log con la reserva y guardar id de Resend ([db16c9c](https://github.com/Jazz09A/backend-CRM-viajes/commit/db16c9cb22f813057cad06bd05f98458ebc0de89))
* **correo:** flag para desactivar OTP y envíos ([619b393](https://github.com/Jazz09A/backend-CRM-viajes/commit/619b39327873815c13a8da5529b89f6e159bb155))
* **correo:** hereda verificacion OTP del correo entre reservas ([0773ce1](https://github.com/Jazz09A/backend-CRM-viajes/commit/0773ce160e2411a204154114dc867d8a4522d25e))
* **correo:** verificación OTP del titular y envío de voucher por Resend ([1f6ec09](https://github.com/Jazz09A/backend-CRM-viajes/commit/1f6ec090c30c7f42e7e2fd1c142f5d0918663828))
* **exportaciones:** manifiesto con cédula completa y fecha de nacimiento ([af1d133](https://github.com/Jazz09A/backend-CRM-viajes/commit/af1d1337a0ee493a58e547a52b501a7de870cdef))
* **vouchers:** WebSocket que avisa al cliente cuando su voucher está listo ([01a4f2a](https://github.com/Jazz09A/backend-CRM-viajes/commit/01a4f2ac6ee4c730eb1e37a8ef8c346e212e5111))


### Bug Fixes

* **adminfx:** normalize tours paginated response ([3015446](https://github.com/Jazz09A/backend-CRM-viajes/commit/30154462375a2e28b8d4c24f0a878d205871e55a))
* **adminfx:** restaura la respuesta paginada de tours ([8d684dd](https://github.com/Jazz09A/backend-CRM-viajes/commit/8d684ddee6f0ab59248185a636977496d024428b))
* **publico:** amplía el límite de OTP por IP ([b7f8800](https://github.com/Jazz09A/backend-CRM-viajes/commit/b7f88008ec5844688f0396ce75458ef95cde2fbc))

## [1.1.0](https://github.com/Jazz09A/backend-CRM-viajes/compare/v1.0.0...v1.1.0) (2026-12-02)


### Features

* **auth:** nuevo rol administrador ([86311bf](https://github.com/Jazz09A/backend-CRM-viajes/commit/86311bfe11653501b289c67aae6d1f9ad85d0124))
* **auth:** nuevo rol administrador (superadmin sin auditoría ni usuarios) ([83922f7](https://github.com/Jazz09A/backend-CRM-viajes/commit/83922f76ac8cf4e0c05f6e3ce788c23d6b011cec))
* backend support for Ruta Clara plan (payment at link creation, 0% cancellation, breakfast flavors, exportaciones) ([dd1d480](https://github.com/Jazz09A/backend-CRM-viajes/commit/dd1d4803e1f39ed5f7b7ea0564675fcdfd1df9c1))
* **brand:** rebranding a Escapate Tours en voucher y textos ([5f0423e](https://github.com/Jazz09A/backend-CRM-viajes/commit/5f0423ef0a9340dfac23acf210f61d3917200aa6))
* **exportaciones:** hoja de cocina con resumen y detalle por pasajero ([204f384](https://github.com/Jazz09A/backend-CRM-viajes/commit/204f3845391dbc644be6a0cec0c8275215ea5ea4))
* **exportaciones:** muestra pasajeros por opción en resumen de cocina ([d4cd1c4](https://github.com/Jazz09A/backend-CRM-viajes/commit/d4cd1c46212ceb3dee4829bb56404f828b2ca87f))
* **metrics:** integra Prometheus — endpoint /metrics, interceptor HTTP y métricas de negocio ([7312968](https://github.com/Jazz09A/backend-CRM-viajes/commit/7312968161596e926ca62f3caf4d3c87ce04d7db))
* **pagos:** comprobante por abono, tope de pago y hoja de desayunos ([29d28b4](https://github.com/Jazz09A/backend-CRM-viajes/commit/29d28b41388ecb7f024029487aa7d0ea4c8b04a7))
* sabores de desayuno en el seed demo y conteo robusto en cocina ([3c7339b](https://github.com/Jazz09A/backend-CRM-viajes/commit/3c7339b00c1180de3e69dccd4ce609b9686e9736))
* **security:** separar variables de entorno + fix(vouchers): tamaño de firma ([88437cb](https://github.com/Jazz09A/backend-CRM-viajes/commit/88437cbc601e72daa9ac5ae85188355b6d728cee))
* **security:** separar variables de entorno local y producción ([fd5557c](https://github.com/Jazz09A/backend-CRM-viajes/commit/fd5557cd82b304074f580ba401834767b2dca12a))
* voucher formal, desayuno de empanadas y puntos de salida por pasajero ([c5427da](https://github.com/Jazz09A/backend-CRM-viajes/commit/c5427dac718be7ff81dfaa525aba223520507472))
* **vouchers:** nuevo formato formal + selección de desayuno y puntos por pasajero ([118fdbe](https://github.com/Jazz09A/backend-CRM-viajes/commit/118fdbe472a66a63d260d6d9c17b3eeefe27fcfa))
* **vouchers:** quita desglose de pagos y prepara comprobante único para reserva ([b4488f5](https://github.com/Jazz09A/backend-CRM-viajes/commit/b4488f58bea0648c36922980341bf76b542f70a3))


### Bug Fixes

* **adminfx:** resolver cliente por documento en claro y 404 ante uuid inválido ([700a575](https://github.com/Jazz09A/backend-CRM-viajes/commit/700a57545c102bee6604c1bcfc063bc4cdb13463))
* **adminfx:** resolver cliente por documento en claro y 404 ante uuid inválido ([90991f1](https://github.com/Jazz09A/backend-CRM-viajes/commit/90991f142bf6e09a65a426c17907db764e984313))
* **deploy:** aumentar espera de healthcheck a 60 segundos ([c92b6b2](https://github.com/Jazz09A/backend-CRM-viajes/commit/c92b6b23afe934da2d7641647edceb94eef7fc75))
* **deploy:** aumentar espera de healthcheck a 60s ([bf3fac7](https://github.com/Jazz09A/backend-CRM-viajes/commit/bf3fac70597993c0df3d6705f2012418929e262a))
* **deploy:** compose apunta a GHCR y CD usa la ruta real del server ([bd4f85f](https://github.com/Jazz09A/backend-CRM-viajes/commit/bd4f85fc0bb8943baf9a533ecb146a4caf84a392))
* **deploy:** corregir rutas del servidor ([b4e7e2d](https://github.com/Jazz09A/backend-CRM-viajes/commit/b4e7e2d6db6c714d804b11cba332b8ef9ad9327b))
* **deploy:** corregir rutas del servidor a /home/alvaro ([fedac84](https://github.com/Jazz09A/backend-CRM-viajes/commit/fedac84c9f9e20027328ec5de96455e8aad2e13e))
* **deploy:** corregir sintaxis YAML del workflow ([6a9f81e](https://github.com/Jazz09A/backend-CRM-viajes/commit/6a9f81ea353df35828d69d9c5d5ebc0ca5b54136))
* **deploy:** corregir sintaxis YAML y transferencia de .env ([b583ef0](https://github.com/Jazz09A/backend-CRM-viajes/commit/b583ef0762db068cf364df832d45ebdc328eb92e))
* **deploy:** expandir variables en heredoc del .env ([1dbf56e](https://github.com/Jazz09A/backend-CRM-viajes/commit/1dbf56e858de4fcdbd42eba737f3d8d8fecf5171))
* **deploy:** expandir variables en heredoc del .env ([3365145](https://github.com/Jazz09A/backend-CRM-viajes/commit/3365145575037abff2eb43c5426f617da0b8b6f1))
* **deploy:** mejorar creación de .env y forzar recreación ([bb7eee8](https://github.com/Jazz09A/backend-CRM-viajes/commit/bb7eee8cc855e5e893b69709a6cf407875cc59e6))
* **deploy:** mejorar creación de .env y forzar recreación de contenedor ([04a98c8](https://github.com/Jazz09A/backend-CRM-viajes/commit/04a98c8376664a80888e7fe8be3cbdf30770d6fd))
* **deploy:** quitar channel_binding=require de DATABASE_URL ([ac8c907](https://github.com/Jazz09A/backend-CRM-viajes/commit/ac8c907d3e5b91575db46e42592338437c869787))
* **deploy:** quitar channel_binding=require de DATABASE_URL ([aa5f180](https://github.com/Jazz09A/backend-CRM-viajes/commit/aa5f180a0c1c4603902e520e589f11e695e923d0))
* **deploy:** quitar volumen de storage local del compose de producción ([046d470](https://github.com/Jazz09A/backend-CRM-viajes/commit/046d47044d12bcfebdb2a4be60681e22c2dd8986))
* **deploy:** usar .env.prod en lugar de .env ([8eb5833](https://github.com/Jazz09A/backend-CRM-viajes/commit/8eb583338210dcd285836b987bbf839eba5bd7ed))
* **deploy:** usar .env.prod en lugar de .env ([4b0b8ca](https://github.com/Jazz09A/backend-CRM-viajes/commit/4b0b8caf86ddf69a8fb858f9c2879f438be26f78))
* **deploy:** usar printf en lugar de heredoc para .env ([cd1b9fd](https://github.com/Jazz09A/backend-CRM-viajes/commit/cd1b9fd9d579eb7de16a5d3a56f556747cc565eb))
* **deploy:** usar printf para .env (evitar heredoc) ([78a2b40](https://github.com/Jazz09A/backend-CRM-viajes/commit/78a2b40e0fb143d11fd884aa6df1226cd2e3e287))
* **deps:** fastify como dependencia directa + integración Neon ([6d0ad6a](https://github.com/Jazz09A/backend-CRM-viajes/commit/6d0ad6af171f8878f895c6deaf62aaceef649b16))
* **metrics:** registry único, DI correcta y status de errores en interceptor ([6f724e9](https://github.com/Jazz09A/backend-CRM-viajes/commit/6f724e955dcd3299d081d9491a1bb1218af23358))
* **setup:** upsert de configuración de agencia en el onboarding ([159f963](https://github.com/Jazz09A/backend-CRM-viajes/commit/159f9631163a128aa6220e132ba7ea2249f852bd))
* **vouchers:** ajustar tamaño de caja de firma y altura de imagen ([c2ac805](https://github.com/Jazz09A/backend-CRM-viajes/commit/c2ac8055a347cc5b49e058b85a9d0968bb714b4b))
* **vouchers:** firma de la empresa ahora se renderiza más grande ([7f48404](https://github.com/Jazz09A/backend-CRM-viajes/commit/7f48404efb00c4a80180ca66cbdfec376db37070))
* **vouchers:** firma de la empresa más grande en el voucher ([8f7175a](https://github.com/Jazz09A/backend-CRM-viajes/commit/8f7175af8be8ccbd685d9b946c94a281788a67eb))
* **voucher:** subida idempotente de archivos y caja de firma ampliada ([71185e6](https://github.com/Jazz09A/backend-CRM-viajes/commit/71185e6baea7554d844ad0e7b575585d85e22a78))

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
