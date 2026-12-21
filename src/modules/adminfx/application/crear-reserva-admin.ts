import { DomainError } from '../../../common/errors';
import type { Reserva } from '../../../database/entities';
import type { PagoAlta, ReservaAdminOps } from './ports';

interface LineaAlta {
  id?: string;
  concepto: string;
  cantidad: number;
  precio_unit_usd: string;
}

interface AjusteAlta {
  id?: string;
  tipo: 'descuento' | 'recargo';
  monto_usd: string;
  motivo: string;
}

export interface BodyCrearReservaAdmin {
  fecha_tour_id: string;
  referencia_interna?: string;
  estimated_pasajeros?: number;
  lineas?: LineaAlta[];
  ajustes?: AjusteAlta[];
  justificacion?: string;
  pago?: PagoAlta;
}

export class CrearReservaAdminUC {
  constructor(private readonly ops: ReservaAdminOps) {}

  async ejecutar(body: BodyCrearReservaAdmin, usuarioId: string) {
    const lineas = Array.isArray(body.lineas) ? body.lineas : [];
    const ajustes = Array.isArray(body.ajustes) ? body.ajustes : [];
    const motivoAlta = 'Alta de reserva con cargos iniciales';
    // Se valida ANTES de crear: si algo está mal no queda una reserva a medias.
    if (lineas.length || ajustes.length) this.validarPrecio({ lineas, ajustes }, motivoAlta);
    if (!body.pago) {
      throw DomainError.validacion('El pago es obligatorio para generar el enlace', [
        { campo: 'pago', codigo: 'VALIDACION', mensaje: 'Registra el pago de la reserva.' },
      ]);
    }
    await this.validarPagoAlta(body.pago);

    const resp = await this.ops.crearReservaBase(
      { fecha_tour_id: body.fecha_tour_id, referencia_interna: body.referencia_interna },
      usuarioId,
    );
    const creada = resp.reserva as unknown as Reserva;

    // Precio administrado en el alta: se reutiliza `guardarPrecio` (misma
    // validación, upsert, recálculo y auditoría que en el detalle). Va ANTES
    // del pago para que el tope del abono tenga el total de la reserva.
    let precio: Record<string, unknown> | null = null;
    if (lineas.length || ajustes.length) {
      const justificacionAlta = String(body.justificacion ?? motivoAlta).trim();
      precio = (await this.ops.guardarPrecio(
        creada.id,
        { motivo: motivoAlta, lineas, ajustes, justificacion: justificacionAlta },
        usuarioId,
      )) as Record<string, unknown>;
    }

    // Pago al crear el enlace: se registra aprobado (misma validación,
    // anti-duplicado y recálculo que el pago manual del panel). Si el monto
    // supera el total, se rechaza y la reserva queda sin pago.
    await this.ops.registrarPagoReserva(creada.id, body.pago, usuarioId);

    // `guardarPrecio` incrementa `version` y recalcula totales; se releen.
    const actualizada = (await this.ops.buscarReserva(creada.id)) ?? creada;
    const reserva = await this.ops.reservaFe(actualizada);
    const enlaceObj =
      typeof resp.enlace === 'object' && resp.enlace !== null
        ? (resp.enlace as { url?: string; token?: string; expira_en?: string })
        : null;
    const enlace = enlaceObj?.url ?? (typeof resp.enlace === 'string' ? resp.enlace : '');
    return {
      reserva,
      enlace,
      expira_en: enlaceObj?.expira_en ?? null,
      whatsapp_url: typeof resp.whatsapp_url === 'string' ? resp.whatsapp_url : undefined,
      advertencias: ((resp.advertencias ?? []) as string[]).map((m) => ({ codigo: 'ADVERTENCIA', mensaje: m })),
      ...(precio ? { precio } : {}),
    };
  }

  /**
   * Valida líneas extra y ajustes antes de persistirlos (compartido por el
   * alta de reserva y por la edición de precio).
   */
  private validarPrecio(
    body: {
      motivo?: string;
      lineas?: { concepto: string; cantidad: number; precio_unit_usd: string }[];
      ajustes?: { tipo: string; monto_usd: string; motivo: string }[];
    },
    motivo: string,
  ) {
    if (!motivo) {
      throw DomainError.validacion('El motivo del cambio de precio es obligatorio', [
        { campo: 'motivo', codigo: 'VALIDACION', mensaje: 'Escribe el motivo del ajuste.' },
      ]);
    }
    for (const [i, l] of (body.lineas ?? []).entries()) {
      if (!String(l.concepto ?? '').trim()) {
        throw DomainError.validacion(`La línea ${i + 1} necesita un concepto`, [
          { campo: `lineas.${i}.concepto`, codigo: 'VALIDACION', mensaje: 'Escribe el concepto.' },
        ]);
      }
      if (!Number.isFinite(Number(l.cantidad)) || Math.floor(Number(l.cantidad)) <= 0) {
        throw DomainError.validacion(`La línea ${i + 1} necesita una cantidad válida`, [
          { campo: `lineas.${i}.cantidad`, codigo: 'VALIDACION', mensaje: 'Cantidad inválida.' },
        ]);
      }
      if (!Number.isFinite(Number(l.precio_unit_usd)) || Number(l.precio_unit_usd) < 0) {
        throw DomainError.validacion(`La línea ${i + 1} necesita un precio válido`, [
          { campo: `lineas.${i}.precio_unit_usd`, codigo: 'VALIDACION', mensaje: 'Precio inválido.' },
        ]);
      }
    }
    for (const [i, a] of (body.ajustes ?? []).entries()) {
      if (a.tipo !== 'descuento' && a.tipo !== 'recargo') {
        throw DomainError.validacion(`El ajuste ${i + 1} tiene un tipo inválido`, [
          { campo: `ajustes.${i}.tipo`, codigo: 'VALIDACION', mensaje: 'Tipo inválido.' },
        ]);
      }
      if (!Number.isFinite(Number(a.monto_usd)) || Number(a.monto_usd) <= 0) {
        throw DomainError.validacion(`El ajuste ${i + 1} necesita un monto válido`, [
          { campo: `ajustes.${i}.monto_usd`, codigo: 'VALIDACION', mensaje: 'Monto inválido.' },
        ]);
      }
      if (!String(a.motivo ?? '').trim()) {
        throw DomainError.validacion(`El ajuste ${i + 1} necesita un motivo`, [
          { campo: `ajustes.${i}.motivo`, codigo: 'VALIDACION', mensaje: 'Escribe el motivo.' },
        ]);
      }
    }
  }

  /** El pago al crear el enlace es obligatorio: método activo y monto válido. */
  private async validarPagoAlta(pago: { metodo_clave?: string; monto?: string }) {
    if (!String(pago.metodo_clave ?? '').trim()) {
      throw DomainError.validacion('Elige el método de pago', [
        { campo: 'pago.metodo_clave', codigo: 'VALIDACION', mensaje: 'Elige un método de pago.' },
      ]);
    }
    const monto = Number(String(pago.monto ?? '').replace(',', '.'));
    if (!Number.isFinite(monto) || monto <= 0) {
      throw DomainError.validacion('Escribe un monto válido', [
        { campo: 'pago.monto', codigo: 'VALIDACION', mensaje: 'Monto inválido.' },
      ]);
    }
    const metodo = await this.ops.buscarMetodoActivo(String(pago.metodo_clave));
    if (!metodo) {
      throw DomainError.validacion('Elige un método de pago activo', [
        { campo: 'pago.metodo_clave', codigo: 'VALIDACION', mensaje: 'Método de pago no disponible.' },
      ]);
    }
  }
}
