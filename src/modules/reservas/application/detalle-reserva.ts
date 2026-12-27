import type { Pasajero } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { construirProgreso } from '../domain/progreso';
import type { ReservaRepository } from './ports';

/** Documentos nunca salen en claro por la API admin (spec 7.2 / 10.5). */
export function enmascararPasajero(p: Pasajero) {
  const { documento_enc, fecha_nacimiento_enc, documento_idx, ...resto } = p;
  return {
    ...resto,
    documento_ultimos4: p.documento_ultimos4,
    documento_enmascarado: p.documento_ultimos4 ? `***${p.documento_ultimos4}` : null,
  };
}

export function whatsappUrl(_token: string, _reservaId: string): string | null {
  return null; // TODO: armar wa.me con plantilla de PlantillaMensaje
}

export async function detalleReserva(repo: ReservaRepository, id: string) {
  const reserva = await repo.buscarReserva(id);
  if (!reserva) throw DomainError.noEncontrado('Reserva');
  const fecha = await repo.buscarFechaTour(reserva.fecha_tour_id);
  const [tour, pasajeros, enlaces] = await Promise.all([
    repo.buscarTour(fecha?.tour_id ?? ''),
    repo.listarPasajeros(id),
    repo.listarEnlaces(id),
  ]);
  return {
    ...reserva,
    pasajeros: pasajeros.map((p) => enmascararPasajero(p)),
    fecha,
    tour,
    enlaces: enlaces.map((e) => ({ id: e.id, estado: e.estado, expira_en: e.expira_en, creado_en: e.creado_en })),
    progreso: construirProgreso(reserva),
  };
}
