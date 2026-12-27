/** @type {import('dependency-cruiser').IConfiguration} */
// Guardrails del plan de migración Clean Architecture (§8 / CA-601).
// Dirección: presentation (controllers) → application → domain;
// infrastructure implementa los puertos de application. Los módulos
// NO se importan entre sí salvo por los puertos expuestos en application/ports.
module.exports = {
  forbidden: [
    {
      name: 'dominio-puro',
      comment:
        'domain/ solo lógica pura: sin Nest, ORM, BD ni nada fuera de su ' +
        'propio dominio y common/ (hallazgos 3.2#5 y 3.2#8 del plan).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/domain/' },
      to: {
        path: [
          'node_modules',
          '^src/database/',
          '^src/config/',
          '^src/modules/',
          '^src/scripts/',
        ],
        // Solo puede importar archivos de su propio domain/ (y common/).
        pathNot: '^src/modules/$1/domain/',
      },
    },
    {
      name: 'aplicacion-pura',
      comment:
        'application/ (puertos + casos de uso) sin typeorm, Nest ni ' +
        'infrastructure/ (hallazgos 3.2#6 y 3.2#7). Los tipos de ' +
        'database/entities se usan como DTO compartido (ADR CA-201).',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/application/' },
      to: {
        path: [
          'node_modules/typeorm',
          'node_modules/@nestjs',
          '^src/modules/[^/]+/infrastructure/',
          '^src/database/data-source',
          '^src/database/migrations',
        ],
      },
    },
    {
      name: 'controllers-sin-orm',
      comment:
        'Los controllers solo parsean y delegan: sin typeorm, repositorios ' +
        'ni entidades (hallazgo 3.2#3).',
      severity: 'error',
      from: { path: '\\.controller\\.ts$' },
      to: {
        path: ['node_modules/typeorm', '^src/database/'],
      },
    },
    {
      name: 'common-sin-modules',
      comment: 'common/ es compartido: no puede importar modules/ (ciclo auditoría).',
      severity: 'error',
      from: { path: '^src/common/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'database-sin-modules',
      comment:
        'database/ es la capa más baja: entidades, migraciones y seeds ' +
        'no importan modules/ (ciclo catálogo, cerrado en CA-318).',
      severity: 'error',
      from: { path: '^src/database/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'common-sin-database',
      comment:
        'common/ tampoco importa database/: cierra el ciclo ' +
        'database↔common del baseline (outbox resuelve la entidad por nombre).',
      severity: 'error',
      from: { path: '^src/common/' },
      to: { path: '^src/database/' },
    },
    {
      name: 'scripts-sin-modulos-vivos',
      comment:
        'Los scripts CLI pueden importar modules/ (fuera de capas), pero ' +
        'jamas al revés — regla implícita cubierta por las demás. Esta solo ' +
        'impide que scripts/ dependa de controllers.',
      severity: 'warn',
      from: { path: '^src/scripts/' },
      to: { path: '\\.controller\\.ts$' },
    },
    {
      name: 'sin-ciclos',
      comment: 'Ningún ciclo de imports entre archivos (los 3 ciclos de §2.3).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: {
      // Tipos generados/dts y el CLI que vive fuera de capas con su propio
      // convenio (los scripts se auditan aparte en la regla warn).
      path: '\\.d\\.ts$',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['main', 'types', 'typings'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
      dot: { collapsePattern: 'node_modules/(@[^/]+/[^/]+|[^/]+)' },
      archi: {
        collapsePattern:
          '^(src/(modules|common|database|config|scripts)[^/]*)|node_modules/(@[^/]+/[^/]+|[^/]+)',
      },
    },
  },
};
