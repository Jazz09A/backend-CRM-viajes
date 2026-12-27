import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { VouchersService, agruparSelecciones } from './vouchers.service';
import { OutboxLegacy } from '../../common/infrastructure/outbox.legacy';

type CorreoEnviado = {
  to: string;
  voucherUrl: string;
};

function queryBuilderMock() {
  const qb: Record<string, unknown> = {};
  for (const metodo of ['update', 'set', 'where', 'andWhere']) {
    qb[metodo] = () => qb;
  }
  qb.execute = async () => ({});
  return qb;
}

function fixture(opts: { correoVerificado?: string | null; claimOk?: boolean } = {}) {
  const voucher = {
    id: 'vou-1',
    reserva_id: 'res-1',
    version: 1,
    tipo: 'final',
    estado: 'generando',
    vigente: false,
    intentos: 0,
    error: null,
  };
  const reserva = {
    id: 'res-1',
    correo_verificado: opts.correoVerificado === undefined ? 'titular@example.com' : opts.correoVerificado,
    fecha_tour_id: 'fecha-1',
    verif_token: 'token-qr',
    codigo: 'VJ-2026-00001',
    respuestas_globales: {},
    total_usd: '120.00',
    aprobado_usd: '40.00',
    reembolsado_usd: '0.00',
  };
  const correoEnviado: CorreoEnviado[] = [];
  let pdfsGenerados = 0;
  let sqlClaim = '';
  let paramsClaim: unknown[] = [];

  const voucherRepo = {
    findOne: async () => voucher,
    save: async (v: typeof voucher) => v,
    createQueryBuilder: () => queryBuilderMock(),
  };
  const ds = {
    options: { type: 'better-sqlite3' },
    query: async (sql: string, params: unknown[]) => {
      sqlClaim = sql;
      paramsClaim = params;
      return { changes: opts.claimOk === false ? 0 : 1 };
    },
    getRepository: () => ({ findOne: async () => null }),
  };
  const config = {
    get: (clave: string) =>
      ({
        publicAppUrl: 'https://admin.example.com',
        publicApiUrl: 'https://api.example.com',
        fileSigningSecret: 'secreto-prueba',
        voucherEmailLinkTtlDays: 30,
      })[clave],
  };
  const archivosService = {
    subir: async () => 'archivo-1',
    obtenerBuffer: async () => ({ buffer: Buffer.from('pdf'), mime: 'application/pdf' }),
  };
  const pdfService = {
    generarPdf: async () => {
      pdfsGenerados += 1;
      return Buffer.from('pdf');
    },
  };
  const gateway = { avisarListo: () => undefined };
  const correo = {
    habilitado: true,
    enviarVoucher: async (data: CorreoEnviado) => {
      correoEnviado.push(data);
    },
  };

  const service = new VouchersService(
    ds as never,
    voucherRepo as never,
    {} as never,
    { findOne: async () => reserva } as never,
    {
      find: async () => [
        {
          es_titular: true,
          nombre: 'Ana Pérez',
          categoria: 'adulto',
          respuestas: {},
          documento_ultimos4: '1234',
        },
      ],
    } as never,
    { findOne: async () => ({ id: 'fecha-1', tour_id: 'tour-1', fecha_salida: '2027-01-15', hora_salida: '08:00' }) } as never,
    { findOne: async () => ({ id: 'tour-1', nombre: 'Morrocoy' }) } as never,
    { findOne: async () => null } as never,
    { find: async () => [] } as never,
    { findOne: async () => null } as never,
    { find: async () => [] } as never,
    { findOne: async () => null } as never,
    archivosService as never,
    pdfService as never,
    gateway as never,
    config as never,
    correo as never,
    {} as never,
    new OutboxLegacy(ds as never),
  );

  return {
    service,
    voucher,
    correoEnviado,
    pdfs: () => pdfsGenerados,
    claim: () => ({ sql: sqlClaim, params: paramsClaim }),
  };
}

describe('VouchersService.procesarVoucher', () => {
  it('genera el PDF y envía el voucher al correo verificado con enlace /api/v1', async () => {
    const f = fixture();

    await f.service.procesarVoucher('vou-1');

    assert.equal(f.pdfs(), 1);
    assert.equal(f.voucher.estado, 'listo');
    assert.equal(f.voucher.vigente, true);
    assert.equal(f.correoEnviado.length, 1);
    assert.equal(f.correoEnviado[0]?.to, 'titular@example.com');
    const url = f.correoEnviado[0]?.voucherUrl ?? '';
    assert.match(
      url,
      /^https:\/\/api\.example\.com\/api\/v1\/public\/voucher\/vou-1\/descarga-email\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    assert.equal(url.includes('/api/v1/api/v1/'), false);
    assert.deepEqual(f.claim().params, ['vou-1', 'generando', 'error', 0]);
  });

  it('no envía correo cuando la reserva no tiene correo verificado', async () => {
    const f = fixture({ correoVerificado: null });

    await f.service.procesarVoucher('vou-1');

    assert.equal(f.pdfs(), 1);
    assert.equal(f.correoEnviado.length, 0);
  });

  it('ignora una segunda ejecución mientras la primera sigue generando', async () => {
    const f = fixture();

    await Promise.all([f.service.procesarVoucher('vou-1'), f.service.procesarVoucher('vou-1')]);

    assert.equal(f.pdfs(), 1);
    assert.equal(f.correoEnviado.length, 1);
  });

  it('si otro proceso ya reclamó el voucher no genera PDF ni envía correo', async () => {
    const f = fixture({ claimOk: false });

    await f.service.procesarVoucher('vou-1');

    assert.equal(f.pdfs(), 0);
    assert.equal(f.correoEnviado.length, 0);
    assert.equal(f.voucher.estado, 'generando');
  });
});

const campoComida = (id: string, momento: string, dia: number, opciones: { valor: string; label: string }[]) => ({
  id,
  tipo: 'select',
  label: `${momento[0].toUpperCase()}${momento.slice(1)} · Día ${dia}`,
  comida: { momento, dia },
  opciones,
});

describe('agruparSelecciones', () => {
  const campos = [
    campoComida('desayuno_dia_1', 'desayuno', 1, [{ valor: 'molida', label: 'Molida' }]),
    campoComida('almuerzo_dia_1', 'almuerzo', 1, [{ valor: 'pollo_frito', label: 'Pollo frito' }]),
    campoComida('desayuno_dia_2', 'desayuno', 2, [{ valor: 'cazon', label: 'Cazón' }]),
    { id: 'punto_abordaje', tipo: 'select', label: 'Punto', opciones: [{ valor: 'ccct', label: 'CCCT' }] },
    { id: 'empanada', tipo: 'select', label: 'Sabor de empanada', opciones: [{ valor: 'queso', label: 'Queso' }] },
    { id: 'cena_dia_2_manual', tipo: 'select', label: 'Cena · Día 2', opciones: [{ valor: 'pasta', label: 'Pasta' }] },
    { id: 'notas', tipo: 'texto', label: 'Notas' },
  ];

  it('agrupa comidas por día usando el tag `comida` y deja el resto suelto', () => {
    const grupos = agruparSelecciones(campos, {
      desayuno_dia_1: 'molida',
      almuerzo_dia_1: 'pollo_frito',
      desayuno_dia_2: 'cazon',
      punto_abordaje: 'ccct',
      empanada: 'queso',
      notas: 'texto libre',
    });
    assert.deepEqual(grupos, [
      { titulo: 'Día 1', items: ['Desayuno: Molida', 'Almuerzo: Pollo frito'] },
      { titulo: 'Día 2', items: ['Desayuno: Cazón'] },
      { titulo: null, items: ['Sabor de empanada: Queso'] },
    ]);
  });

  it('campo sin tag `comida` pero con label «X · Día N» agrupa por el label', () => {
    const grupos = agruparSelecciones(campos, { cena_dia_2_manual: 'pasta' });
    assert.deepEqual(grupos, [{ titulo: 'Día 2', items: ['Cena: Pasta'] }]);
  });

  it('omite campos vacíos, no-select y punto_abordaje', () => {
    assert.deepEqual(agruparSelecciones(campos, {}), []);
    assert.deepEqual(agruparSelecciones(campos, { punto_abordaje: 'ccct', notas: 'x' }), []);
    assert.deepEqual(agruparSelecciones(campos, { desayuno_dia_1: '' }), []);
  });

  it('multiselect junta los valores en un solo ítem', () => {
    const camposMulti = [
      { id: 'extras', tipo: 'multiselect', label: 'Extras', opciones: [
        { valor: 'a', label: 'A' }, { valor: 'b', label: 'B' },
      ] },
    ];
    assert.deepEqual(agruparSelecciones(camposMulti, { extras: ['a', 'b'] }), [
      { titulo: null, items: ['Extras: A, B'] },
    ]);
  });
});
