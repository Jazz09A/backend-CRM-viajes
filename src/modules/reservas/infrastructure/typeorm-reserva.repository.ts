import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  EnlaceReserva,
  FechaTour,
  Firma,
  Pasajero,
  PlantillaTerminosVersion,
  Reserva,
  Tarifa,
  Tour,
  TourFormVersion,
} from '../../../database/entities';
import { In } from 'typeorm';
import type { FiltroListadoReservas, ReservaRepository } from '../application/ports';

@Injectable()
export class TypeOrmReservaRepository implements ReservaRepository {
  constructor(
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(EnlaceReserva) private readonly enlaces: Repository<EnlaceReserva>,
    @InjectRepository(Pasajero) private readonly pasajeros: Repository<Pasajero>,
    @InjectRepository(FechaTour) private readonly fechas: Repository<FechaTour>,
    @InjectRepository(Tour) private readonly tours: Repository<Tour>,
    @InjectRepository(TourFormVersion) private readonly formVersions: Repository<TourFormVersion>,
    @InjectRepository(Tarifa) private readonly tarifas: Repository<Tarifa>,
    @InjectRepository(Firma) private readonly firmas: Repository<Firma>,
    @InjectRepository(PlantillaTerminosVersion) private readonly terminosVersions: Repository<PlantillaTerminosVersion>,
  ) {}

  buscarReserva(id: string) {
    return this.reservas.findOne({ where: { id } });
  }

  crearReserva(datos: Partial<Reserva>) {
    return this.reservas.save(this.reservas.create(datos));
  }

  guardarReserva(reserva: Reserva) {
    return this.reservas.save(reserva);
  }

  listarReservasAdmin(filtro: FiltroListadoReservas) {
    const qb = this.reservas.createQueryBuilder('r')
      .orderBy('r.creado_en', 'DESC')
      .take(50);

    if (filtro.fechaTourId) qb.andWhere('r.fecha_tour_id = :fid', { fid: filtro.fechaTourId });
    if (filtro.estados) qb.andWhere('r.estado IN (:...estados)', { estados: filtro.estados });
    if (filtro.estadosPago) qb.andWhere('r.estado_pago IN (:...eps)', { eps: filtro.estadosPago });
    if (filtro.q) {
      qb.andWhere(
        `(r.ref_corta LIKE :q OR r.codigo LIKE :q OR r.referencia_interna LIKE :q)`,
        { q: `%${filtro.q}%` },
      );
    }
    return qb.getMany();
  }

  listarPasajeros(reservaId: string) {
    return this.pasajeros.find({ where: { reserva_id: reservaId }, order: { orden: 'ASC' } });
  }

  buscarTitular(reservaId: string) {
    return this.pasajeros.findOne({ where: { reserva_id: reservaId, es_titular: true } });
  }

  crearPasajero(datos: Partial<Pasajero>) {
    return this.pasajeros.save(this.pasajeros.create(datos));
  }

  guardarPasajero(pasajero: Pasajero) {
    return this.pasajeros.save(pasajero);
  }

  async guardarPasajeros(pasajeros: Pasajero[]) {
    await this.pasajeros.save(pasajeros);
  }

  listarTitularesPorDocumentoIdx(documentoIdx: string) {
    return this.pasajeros.find({
      where: { documento_idx: documentoIdx, es_titular: true },
      take: 50,
    });
  }

  listarTarifas(fechaTourId: string) {
    return this.tarifas.find({ where: { fecha_tour_id: fechaTourId } });
  }

  buscarReservaPorCorreoVerificado(reservaIds: string[], correo: string) {
    if (!reservaIds.length) return Promise.resolve(null);
    return this.reservas.findOne({ where: { id: In(reservaIds), correo_verificado: correo } });
  }

  buscarFirmaVigente(reservaId: string) {
    return this.firmas.findOne({
      where: { reserva_id: reservaId, vigente: true },
      order: { creado_en: 'DESC' },
    });
  }

  crearFirma(datos: Partial<Firma>) {
    return this.firmas.save(this.firmas.create(datos));
  }

  buscarTerminosVersion(id: string) {
    return this.terminosVersions.findOne({ where: { id } });
  }

  listarEnlaces(reservaId: string) {
    return this.enlaces.find({ where: { reserva_id: reservaId }, order: { creado_en: 'DESC' } });
  }

  async revocarEnlacesVigentes(reservaId: string, revocadoEn: Date, revocadoPor: string) {
    await this.enlaces.update(
      { reserva_id: reservaId, estado: 'vigente' },
      { estado: 'revocado', revocado_en: revocadoEn, revocado_por: revocadoPor },
    );
  }

  crearEnlace(datos: Partial<EnlaceReserva>) {
    return this.enlaces.save(this.enlaces.create(datos));
  }

  buscarEnlacePorHash(hash: string) {
    return this.enlaces.findOne({ where: { token_hash: hash } });
  }

  guardarEnlace(enlace: EnlaceReserva) {
    return this.enlaces.save(enlace);
  }

  buscarFechaTour(id: string) {
    return this.fechas.findOne({ where: { id } });
  }

  buscarTour(id: string) {
    return this.tours.findOne({ where: { id } });
  }

  buscarFormVersionPublicada(tourId: string) {
    return this.formVersions.findOne({
      where: { tour_id: tourId, estado: 'publicada' },
      order: { version: 'DESC' },
    });
  }
}
