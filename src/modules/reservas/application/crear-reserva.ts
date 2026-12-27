import { randomBytes } from 'crypto';
import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import type { ReservaStateMachine } from '../reserva-state-machine';
import type { CrearReservaDto } from '../reservas.dto';
import { detalleReserva, whatsappUrl } from './detalle-reserva';
import type { CupoGateway, ReservaRepository } from './ports';

export function generarRefCorta(): string {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join('');
}

export class CrearReservaUC {
  constructor(
    private readonly repo: ReservaRepository,
    private readonly cupos: CupoGateway,
    private readonly stateMachine: Pick<ReservaStateMachine, 'crearEnlace'>,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(dto: CrearReservaDto, usuarioId: string) {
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
      reserva: await detalleReserva(this.repo, reserva.id),
      enlace: {
        token,
        url: `/r/${token}`,
        expira_en: enlace.expira_en.toISOString(),
      },
      whatsapp_url: whatsappUrl(token, reserva.id),
      advertencias,
    };
  }
}
