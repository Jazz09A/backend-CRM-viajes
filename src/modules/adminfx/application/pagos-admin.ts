import { DomainError } from '../../../common/errors';
import { sha256Hex } from '../../../common/crypto.util';
import type { Reserva } from '../../../database/entities';
import type { DatosReembolso, PagosAdminOps } from './ports';

const num = (v: unknown) => Number(v ?? 0);

export class PagosAdminUC {
  constructor(private readonly ops: PagosAdminOps) {}

  async listar(f: Record<string, string | undefined>) {
    const { rows, total, limite, cursor } = await this.ops.listarPagos(f);
    const claves = await this.ops.clavesMetodo();
    const reservasRows = rows.length ? await this.ops.reservasPorIds(rows.map((p) => p.reserva_id)) : [];
    const reservaPorId = new Map(reservasRows.map((r) => [r.id, r]));
    const preReservas = await this.ops.precargarReservas(reservasRows);
    const items = await Promise.all(
      rows.map(async (p) => {
        const fe = await this.ops.pagoFe(p, claves);
        const reserva = reservaPorId.get(p.reserva_id);
        fe.reserva = reserva ? await this.ops.reservaFe(reserva, { pre: preReservas }) : null;
        return fe;
      }),
    );
    return { items, next_cursor: cursor + limite < total ? String(cursor + limite) : null, total };
  }

  async detalle(id: string) {
    const p = await this.ops.buscarPago(id);
    if (!p) throw DomainError.noEncontrado('Pago');
    const fe = await this.ops.pagoFe(p);
    const reserva = await this.ops.buscarReserva(p.reserva_id);
    if (!reserva) throw DomainError.noEncontrado('Reserva del pago');
    fe.reserva = await this.ops.reservaFe(reserva);
    return fe;
  }

  /** Comprobante de pago en PDF: lo genera si aún no existe. */
  async recibo(id: string) {
    const p = await this.ops.buscarPago(id);
    if (!p) throw DomainError.noEncontrado('Pago');
    return this.ops.urlRecibo(id);
  }

  /**
   * Acciones correctivas sobre un pago. Ya no existe la aprobación: el pago
   * nace aprobado al registrarse. Sólo queda **anular** (con motivo).
   */
  async validar(id: string, body: { accion: string; motivo?: string }, usuarioId: string) {
    if (body.accion !== 'anular') {
      throw DomainError.validacion('Los pagos ya no se aprueban ni se rechazan: se registran aprobados. Sólo queda anularlos.');
    }
    await this.ops.anularPago(id, body.motivo ?? 'Anulado por operador', usuarioId);
    const p = await this.ops.buscarPago(id);
    const reserva = p ? await this.ops.buscarReserva(p.reserva_id) : null;
    return { ok: true, saldo_usd: reserva ? (await this.ops.reservaFe(reserva)).saldo_usd : '0.00' };
  }

  async registrarEfectivo(id: string, body: { monto: string; referencia?: string; nota?: string }, usuarioId: string) {
    const reserva = await this.ops.buscarReserva(id);
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    const efectivo = await this.ops.buscarMetodo('efectivo');
    if (!efectivo) throw DomainError.validacion('Método efectivo no configurado');
    const monto = Number(body.monto);
    if (!Number.isFinite(monto) || monto <= 0) throw DomainError.validacion('Monto inválido');
    this.validarPagoContraSaldo(reserva, monto);
    const pago = await this.ops.crearPago({
      reserva_id: id,
      metodo_id: efectivo.id,
      origen: 'operador',
      estado: 'aprobado',
      monto_reportado: monto.toFixed(2),
      monto: monto.toFixed(2),
      moneda: 'USD',
      tasa: '1',
      monto_usd_equivalente: monto.toFixed(2),
      esperado_usd: num(reserva.total_usd).toFixed(2),
      fecha_pago: new Date().toISOString().slice(0, 10),
      referencia: body.referencia ?? null,
      referencia_norm: body.referencia ? sha256Hex(body.referencia.toLowerCase().trim()).slice(0, 32) : null,
      campos_extra: { _nota: body.nota ?? '', _registrado_por_nombre: 'Operador' },
      registrado_por: usuarioId,
      validado_por: usuarioId,
      validado_en: new Date(),
    });
    void pago;
    await this.ops.recalcularEstadoPago(id);
    // Si el pago cubre el saldo, la reserva queda confirmada (código +
    // voucher). Antes había que confirmarla a mano.
    await this.confirmarSiCubierto(id, usuarioId, `Pago en efectivo de USD ${monto.toFixed(2)}`);
    // Comprobante del abono (mejor esfuerzo: si falla, se regenera al descargar).
    await this.ops.generarRecibo(pago.id);
    return { ok: true, pago_id: pago.id };
  }

  /**
   * Anota los datos de un pago desde la reserva (el cliente NO reporta nada).
   * El pago **nace aprobado**: no hay cola ni validación, y si cubre el saldo
   * la reserva pendiente se confirma sola (código + voucher).
   */
  async registrarPagoReserva(
    id: string,
    body: {
      metodo_clave: string;
      monto: string;
      moneda?: string;
      fecha_pago?: string;
      referencia?: string;
      nota?: string;
    },
    usuarioId: string,
  ) {
    const reserva = await this.ops.buscarReserva(id);
    if (!reserva) throw DomainError.noEncontrado('Reserva');

    const metodo = await this.ops.buscarMetodo(String(body.metodo_clave ?? ''), true);
    if (!metodo) throw DomainError.validacion('Elige un método de pago activo');

    const moneda = (['USD', 'VES', 'USDT'].includes(String(body.moneda))
      ? body.moneda
      : 'USD') as 'USD' | 'VES' | 'USDT';
    const montoNum = Number(String(body.monto ?? '').replace(',', '.'));
    if (!Number.isFinite(montoNum) || montoNum <= 0) {
      throw DomainError.validacion('Escribe un monto válido');
    }

    let tasa = 1;
    if (moneda === 'VES') {
      const vigente = await this.ops.tasaVigente();
      tasa = Number(vigente?.tasa ?? 0);
      if (!Number.isFinite(tasa) || tasa <= 0) {
        throw DomainError.validacion('No hay una tasa de cambio vigente para bolívares');
      }
    }
    const montoUsd = moneda === 'VES' ? montoNum / tasa : montoNum;
    this.validarPagoContraSaldo(reserva, montoUsd);

    const referencia = body.referencia?.trim() || null;
    const referenciaNorm = referencia ? referencia.toUpperCase().replace(/[^A-Z0-9]/g, '') : null;

    // Anti-duplicado: mismo método + referencia normalizada en otra reserva.
    let duplicadoDe: string | null = null;
    if (referenciaNorm) {
      const dup = await this.ops.buscarPagoDuplicado(metodo.clave, referenciaNorm, id);
      duplicadoDe = dup?.id ?? null;
    }

    const usuario = await this.ops.buscarUsuario(usuarioId);
    const pago = await this.ops.crearPago({
      reserva_id: id,
      metodo_id: metodo.id,
      origen: 'operador',
      estado: 'aprobado',
      monto_reportado: montoNum.toFixed(2),
      monto: montoNum.toFixed(2),
      moneda,
      tasa: tasa.toFixed(4),
      monto_usd_equivalente: montoUsd.toFixed(2),
      esperado_usd: num(reserva.total_usd).toFixed(2),
      fecha_pago: body.fecha_pago || new Date().toISOString().slice(0, 10),
      referencia,
      referencia_norm: referenciaNorm,
      campos_extra: {
        _nota: body.nota ?? '',
        _registrado_por_nombre: usuario?.nombre ?? 'Agencia',
      },
      registrado_por: usuarioId,
      validado_por: usuarioId,
      validado_en: new Date(),
      duplicado_de_pago_id: duplicadoDe,
    });

    await this.ops.recalcularEstadoPago(id);

    // Si el pago cubre el saldo, la reserva pendiente se confirma sola
    // (código + voucher). Antes había que confirmarla a mano.
    await this.confirmarSiCubierto(id, usuarioId, `Pago registrado de ${moneda} ${montoNum.toFixed(2)}`);
    // Comprobante del abono (mejor esfuerzo: si falla, se regenera al descargar).
    await this.ops.generarRecibo(pago.id);
    return { ok: true, pago_id: pago.id };
  }

  async reembolsar(id: string, body: { monto: string; metodo: string; motivo: string }, usuarioId: string) {
    const p = await this.ops.buscarPago(id);
    if (!p) throw DomainError.noEncontrado('Pago');
    await this.ops.registrarReembolso(
      id,
      {
        monto_usd: Number(body.monto),
        metodo: body.metodo,
        motivo: body.motivo,
        fecha: new Date().toISOString().slice(0, 10),
      } as DatosReembolso,
      usuarioId,
    );
    return { ok: true };
  }

  /** Confirmación automática cuando el saldo queda cubierto (pendiente_pago). */
  private async confirmarSiCubierto(reservaId: string, usuarioId: string, motivo: string) {
    const actualizada = await this.ops.buscarReserva(reservaId);
    if (actualizada && actualizada.estado === 'pendiente_pago') {
      const saldo = num(actualizada.total_usd) - (num(actualizada.aprobado_usd) - num(actualizada.reembolsado_usd));
      if (saldo <= 0.005) {
        await this.ops.confirmarPagoTransicion(reservaId, usuarioId, motivo);
        await this.ops.procesarVoucher(reservaId);
      }
    }
  }

  /** Total, pagado y saldo pendiente de una reserva (misma fórmula que el FE). */
  private saldoDeReserva(reserva: Reserva): { total: number; pagado: number; saldo: number } {
    const total = num(reserva.total_usd);
    const pagado = num(reserva.aprobado_usd) - num(reserva.reembolsado_usd);
    return { total, pagado, saldo: Math.max(0, total - pagado) };
  }

  /**
   * Un abono no puede superar el saldo pendiente ni registrarse cuando la
   * reserva ya está liquidada. Sólo aplica cuando el total es conocido.
   */
  private validarPagoContraSaldo(reserva: Reserva, montoUsd: number): void {
    const { total, saldo } = this.saldoDeReserva(reserva);
    if (total <= 0) return;
    if (saldo <= 0.005) {
      throw new DomainError(
        422,
        'RESERVA_LIQUIDADA',
        'La reserva ya está liquidada: no se pueden registrar más pagos.',
      );
    }
    if (montoUsd > saldo + 0.005) {
      throw new DomainError(
        422,
        'MONTO_EXCEDE_SALDO',
        `El monto supera el saldo pendiente (USD ${saldo.toFixed(2)}).`,
        [
          {
            campo: 'monto',
            codigo: 'MONTO_EXCEDE_SALDO',
            mensaje: `Máximo USD ${saldo.toFixed(2)}.`,
          },
        ],
      );
    }
  }
}
