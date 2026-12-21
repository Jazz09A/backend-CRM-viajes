import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Reserva } from '../../database/entities';
import type { AppConfig } from '../../config/configuration';
import { DomainError } from '../../common/errors';
import { ReservaStateMachine } from './reserva-state-machine';
import { RELOJ, Reloj } from '../../common/reloj';
import { detalleReserva, whatsappUrl } from './application/detalle-reserva';
import { CrearReservaUC, generarRefCorta } from './application/crear-reserva';
import { CancelarReservaUC } from './application/cancelar-reserva';
import { RegenerarEnlaceUC } from './application/regenerar-enlace';
import { ExtenderHoldUC } from './application/extender-hold';
import {
  CUPO_GW,
  RESERVA_REPO,
  type CupoGateway,
  type ReservaRepository,
} from './application/ports';
import type { CrearReservaDto } from './reservas.dto';

@Injectable()
export class ReservasService {
  constructor(
    @Inject(RESERVA_REPO) private readonly repo: ReservaRepository,
    @Inject(CUPO_GW) private readonly cupos: CupoGateway,
    private readonly stateMachine: ReservaStateMachine,
    @Inject(RELOJ) private readonly reloj: Reloj,
    private readonly crearUC: CrearReservaUC,
    private readonly cancelarUC: CancelarReservaUC,
    private readonly regenerarEnlaceUC: RegenerarEnlaceUC,
    private readonly extenderHoldUC: ExtenderHoldUC,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /** POST /admin/reservas — crea reserva en enlace_creado + enlace (spec 6.5). */
  crear(dto: CrearReservaDto, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true }).UC_RESERVAS_CREAR) {
      return this.crearUC.ejecutar(dto, usuarioId);
    }
    return this.crearLegacy(dto, usuarioId);
  }

  private async crearLegacy(dto: CrearReservaDto, usuarioId: string) {
    const fecha = await this.repo.buscarFechaTour(dto.fecha_tour_id);
    if (!fecha) throw DomainError.noEncontrado('Fecha');
    if (fecha.estado !== 'publicada') {
      throw DomainError.validacion('La fecha no está publicada', [
        { campo: 'fecha_tour_id', codigo: 'FECHA_NO_PUBLICADA', mensaje: 'La fecha no está disponible' },
      ]);
    }
    // Corte de venta (RF-2.7).
    const salida = new Date(`${fecha.fecha_salida}T${fecha.hora_salida}:00`);
    const corte = new Date(salida.getTime() - fecha.corte_venta_horas * 3600 * 1000);
    if (this.reloj.ahora() > corte) {
      throw DomainError.validacion('La venta de esta fecha ya cerró', [
        { campo: 'fecha_tour_id', codigo: 'FECHA_CERRADA', mensaje: 'Corte de venta superado' },
      ]);
    }
    const disponibilidad = await this.cupos.disponibilidad(fecha.id);
    if (disponibilidad.disponible <= 0) {
      throw DomainError.validacion('Sin cupo disponible', [
        { campo: 'fecha_tour_id', codigo: 'SIN_CUPO', mensaje: 'La fecha está agotada' },
      ]);
    }

    // La reserva congela la versión publicada del formulario: así el panel
    // puede traducir las respuestas (p. ej. «guatire_castillejo» →
    // «Emporium Nuevo Castillejo») con las opciones de esa versión.
    const formVersion = await this.repo.buscarFormVersionPublicada(fecha.tour_id);

    const reserva = await this.repo.crearReserva({
      ref_corta: generarRefCorta(),
      fecha_tour_id: fecha.id,
      form_version_id: formVersion?.id ?? null,
      referencia_interna: dto.referencia_interna ?? null,
      estado: 'enlace_creado',
      estado_pago: 'sin_pago',
      creada_por: usuarioId,
      ultima_actividad_en: this.reloj.ahora(),
    });

    const { token, enlace } = await this.stateMachine.crearEnlace(reserva.id, usuarioId);
    const advertencias: string[] = [];
    if (disponibilidad.disponible <= 3) advertencias.push('Quedan pocos cupos');

    return {
      reserva: await this.detalle(reserva.id),
      enlace: {
        token,
        url: `/r/${token}`,
        expira_en: enlace.expira_en.toISOString(),
      },
      whatsapp_url: whatsappUrl(token, reserva.id),
      advertencias,
    };
  }

  async listar(query: {
    tour_id?: string;
    fecha_tour_id?: string;
    estado?: string;
    estado_pago?: string;
    q?: string;
    limite?: string;
    cursor?: string;
  }) {
    const datos = await this.repo.listarReservasAdmin({
      fechaTourId: query.fecha_tour_id,
      estados: query.estado?.split(','),
      estadosPago: query.estado_pago?.split(','),
      q: query.q,
    });
    return { datos: datos.map((r) => this.resumenAdmin(r)), siguiente_cursor: null };
  }

  detalle(id: string) {
    return detalleReserva(this.repo, id);
  }

  cancelar(id: string, dto: { origen: 'cliente' | 'agencia' | 'fuerza_mayor'; motivo: string; forzar?: boolean }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true }).UC_RESERVAS_CANCELAR) {
      return this.cancelarUC.ejecutar(id, dto, usuarioId);
    }
    return this.stateMachine.transicionar(id, 'cancelar', { tipo: 'usuario', id: usuarioId }, {
      motivo: dto.motivo,
      datos: { origen: dto.origen },
    });
  }

  async reactivar(id: string, usuarioId: string) {
    const reserva = await this.stateMachine.transicionar(id, 'reactivar', { tipo: 'usuario', id: usuarioId });
    await this.stateMachine.crearEnlace(reserva.id, usuarioId);
    return this.detalle(id);
  }

  regenerarEnlace(id: string, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true }).UC_RESERVAS_ENLACES) {
      return this.regenerarEnlaceUC.ejecutar(id, usuarioId);
    }
    return this.regenerarEnlaceLegacy(id, usuarioId);
  }

  private async regenerarEnlaceLegacy(id: string, usuarioId: string) {
    const reserva = await this.repo.buscarReserva(id);
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    await this.repo.revocarEnlacesVigentes(id, this.reloj.ahora(), usuarioId);
    const { token } = await this.stateMachine.crearEnlace(id, usuarioId);
    return { enlace: { token, url: `/r/${token}` }, whatsapp_url: whatsappUrl(token, id) };
  }

  extenderHold(id: string, horas: number, motivo: string, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true }).UC_RESERVAS_ENLACES) {
      return this.extenderHoldUC.ejecutar(id, horas, motivo, usuarioId);
    }
    return this.extenderHoldLegacy(id, horas, motivo, usuarioId);
  }

  private async extenderHoldLegacy(id: string, horas: number, _motivo: string, _usuarioId: string) {
    const reserva = await this.repo.buscarReserva(id);
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    if (reserva.cupo_estado !== 'retenido' || !reserva.expira_en) {
      throw DomainError.transicionInvalida('La reserva no tiene un hold activo');
    }
    const maxHoras = Math.min(horas, 72);
    reserva.expira_en = new Date(this.reloj.ahora().getTime() + maxHoras * 3600 * 1000);
    reserva.version += 1;
    await this.repo.guardarReserva(reserva);
    return this.detalle(id);
  }

  // ── helpers ───────────────────────────────────────────────────────────

  private resumenAdmin(r: Reserva) {
    return {
      id: r.id,
      ref_corta: r.ref_corta,
      codigo: r.codigo,
      estado: r.estado,
      estado_pago: r.estado_pago,
      fecha_tour_id: r.fecha_tour_id,
      creada_en: r.creado_en,
      version: r.version,
    };
  }

  // Expuesto para el módulo público.
  async obtenerReserva(id: string) {
    return this.repo.buscarReserva(id);
  }
}
