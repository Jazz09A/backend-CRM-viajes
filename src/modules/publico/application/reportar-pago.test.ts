import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MetodoPago } from '../../../database/entities';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import { ReportarPagoUC } from './reportar-pago';
import { RelojFijo } from '../../../common/reloj';
import { DomainError } from '../../../common/errors';
import { ArchivoFake, ContextoFake, PagoFake } from './testing/fakes';
import { ConfigFake, SmFake } from '../../reservas/application/testing/fakes';
import type { ContextoFlujo } from './contexto';

const NOW = new Date('2026-02-16T12:00:00Z');
const RELOJ = new RelojFijo(NOW);

function ctxBase(): ContextoFlujo {
    return {
        enlace: { id: 'lnk-1', token: 'tok', reserva_id: 'res-1' },
        reserva: { id: 'res-1', estado: 'en_registro', estado_pago: 'pendiente', expira_en: '2026-02-16T13:00:00Z', total_usd: '100.00', version: 3 },
        pasajeros: [],
        fecha: { id: 'fecha-1', tour_id: 'tour-1', fecha: '2026-03-01' },
        tour: { id: 'tour-1', titulo: 'Altai' },
        formVersion: null,
        tarifas: [],
        cupos: [],
        puntos: [],
        puntosTour: [],
        firma: null,
        voucher: null,
        pagos: [],
        ajustes: [],
        lineas: [],
        config: new Map<string, unknown>([['reporte_pago_cliente', true]]),
        politica: null,
        tasa: { id: 'tasa-1', tasa: '90.00' },
    } as unknown as ContextoFlujo;
}

function armar(ctx: ContextoFlujo) {
    const ctxGw = new ContextoFake();
    ctxGw.ctx = ctx;
    const sm = new SmFake();
    sm.resolucion = { reserva: ctx.reserva, enlace: ctx.enlace } as never;
    const config = new ConfigFake();
    const archivos = new ArchivoFake();
    const pagos = new PagoFake();
    pagos.metodos.push(
        { id: 'met-1', clave: 'card', activo: true, solo_operador: false, orden: 1 } as MetodoPago,
        { id: 'met-2', clave: 'usdt', activo: true, solo_operador: false, orden: 2 } as MetodoPago,
    );
    const uc = new ReportarPagoUC(ctxGw, sm as unknown as ReservaStateMachine, config, archivos, pagos, RELOJ);
    return { uc, pagos, archivos, sm };
}

describe('ReportarPagoUC', () => {
    it('happy path:  pago reportado, recalc + comprobante', async () => {
        const { uc, pagos } = armar(ctxBase());
        const r = await uc.ejecutar('tok', { metodo_clave: 'card', monto: '50', moneda: 'USD' });
        assert.ok(r.pago_id);
        assert.equal(pagos.pagos.length, 1);
        const p = pagos.pagos[0];
        assert.equal(p.origen, 'cliente');
        assert.equal(p.estado, 'reportado');
        assert.equal(p.moneda, 'USD');
        assert.equal(p.monto_usd_equivalente, '50.00');
        assert.equal(p.esperado_usd, '100.00');
        assert.deepEqual(pagos.recalculadas, ['res-1']);
        assert.deepEqual(pagos.comprobantes, [p.id]);
    });

    it('PAGO_CLIENTE_DESACTIVADO   ', async () => {
        const ctx = ctxBase();
        ctx.config = new Map([['reporte_pago_cliente', false]]);
        const { uc } = armar(ctx);
        await assert.rejects(
            () => uc.ejecutar('tok', { metodo_clave: 'card', monto: '50' }),
            (e: unknown) => (e as DomainError).codigo === 'PAGO_CLIENTE_DESACTIVADO',
        );
    });

    it('   → 404', async () => {
        const { uc } = armar(ctxBase());
        await assert.rejects(
            () => uc.ejecutar('tok', { metodo_clave: 'nonexist', monto: '50' }),
            (e: unknown) => (e as DomainError).status === 404 || (e as DomainError).codigo === 'NOT_FOUND',
        );
    });

    it('VES:   tasa ctx', async () => {
        const { uc, pagos } = armar(ctxBase());
        const r = await uc.ejecutar('tok', { metodo_clave: 'card', monto: '4500', moneda: 'VES' });
        const p = pagos.pagos.find((x) => x.id === r.pago_id)!;
        // 4500 / 90 = 50 USD
        assert.equal(p.monto_usd_equivalente, '50.00');
        assert.equal(p.tasa, '90.0000');
        assert.equal(p.moneda, 'VES');
    });

    it('  referencia_norm    → ', async () => {
        const { uc, pagos } = armar(ctxBase());
        pagos.pagos.push({
            id: 'pago-old',
            reserva_id: 'res-OTHER',
            metodo_id: 'met-1',
            referencia_norm: 'ABC123',
            estado: 'reportado',
        } as never);
        const r = await uc.ejecutar('tok', { metodo_clave: 'card', monto: '50', referencia: 'abc-123' });
        const p = pagos.pagos.find((x) => x.id === r.pago_id)!;
        assert.equal(p.referencia_norm, 'ABC123');
        assert.equal(p.duplicado_de_pago_id, 'pago-old');
    });

    it('comprobante_preview base64 → subir +   campos_extra', async () => {
        const { uc, pagos, archivos } = armar(ctxBase());
        const r = await uc.ejecutar('tok', {
            metodo_clave: 'card', monto: '50',
            comprobante_preview: 'aGVsbG8=', comprobante_nombre: 'recibo.png',
        });
        const p = pagos.pagos.find((x) => x.id === r.pago_id)!;
        assert.equal(archivos.subidas.length, 1);
        assert.equal(archivos.subidas[0].proposito, 'comprobante');
        assert.equal(p.comprobante_archivo_id, 'arc-1');
        const extra = p.campos_extra as { _comprobante?: { nombre: string } };
        assert.equal(extra?._comprobante?.nombre, 'recibo.png');
    });

    it('  USD  → 422', async () => {
        const { uc } = armar(ctxBase());
        await assert.rejects(
            () => uc.ejecutar('tok', { metodo_clave: 'card', monto: '99999', moneda: 'USD' }),
            (e: unknown) => (e as DomainError).status === 422 || (e as DomainError).codigo === 'VALIDACION',
        );
    });

    it('comprobante fall → pago   ', async () => {
        const { uc, pagos } = armar(ctxBase());
        pagos.fallarComprobante = true;
        const r = await uc.ejecutar('tok', { metodo_clave: 'card', monto: '50' });
        assert.ok(r.pago_id);
        assert.equal(pagos.comprobantes.length, 0); //  
    });
});
