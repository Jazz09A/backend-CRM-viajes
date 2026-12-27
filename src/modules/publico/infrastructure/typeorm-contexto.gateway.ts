import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  CupoOpcion,
  EnlaceReserva,
  FechaTour,
  Firma,
  Idempotencia,
  Pago,
  Pasajero,
  PoliticaCancelacion,
  PuntoSalida,
  Reserva,
  ReservaAjuste,
  ReservaLinea,
  Tarifa,
  TasaCambio,
  Tour,
  TourFormVersion,
  TourPuntoAbordaje,
  Voucher,
} from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { CacheTtl } from '../../../common/cache-ttl';
import { RELOJ, Reloj } from '../../../common/reloj';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/configuration';
import { ConfiguracionService } from '../../configuracion/configuracion.service';
import { CONFIG_GW, type ConfiguracionGateway } from '../../reservas/application/ports';
import type { ContextoFlujo, ContextoGateway, IdempotenciaGateway } from '../application/contexto';

@Injectable()
export class TypeOrmContextoGateway implements ContextoGateway {
  private readonly cacheEstatico = new CacheTtl();

  constructor(
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(EnlaceReserva) private readonly enlaces: Repository<EnlaceReserva>,
    @InjectRepository(Pasajero) private readonly pasajeros: Repository<Pasajero>,
    @InjectRepository(FechaTour) private readonly fechas: Repository<FechaTour>,
    @InjectRepository(Tarifa) private readonly tarifas: Repository<Tarifa>,
    @InjectRepository(Tour) private readonly tours: Repository<Tour>,
    @InjectRepository(TourFormVersion) private readonly formVersions: Repository<TourFormVersion>,
    @InjectRepository(PuntoSalida) private readonly puntos: Repository<PuntoSalida>,
    @InjectRepository(TourPuntoAbordaje) private readonly puntosTour: Repository<TourPuntoAbordaje>,
    @InjectRepository(CupoOpcion) private readonly cuposOpcion: Repository<CupoOpcion>,
    @InjectRepository(Firma) private readonly firmas: Repository<Firma>,
    @InjectRepository(Voucher) private readonly vouchers: Repository<Voucher>,
    @InjectRepository(Pago) private readonly pagos: Repository<Pago>,
    @InjectRepository(ReservaAjuste) private readonly ajustes: Repository<ReservaAjuste>,
    @InjectRepository(PoliticaCancelacion) private readonly politicas: Repository<PoliticaCancelacion>,
    @InjectRepository(TasaCambio) private readonly tasas: Repository<TasaCambio>,
    @InjectRepository(ReservaLinea) private readonly lineasRepo: Repository<ReservaLinea>,
    private readonly configService: ConfiguracionService,
    @Inject(CONFIG_GW) private readonly configGw: ConfiguracionGateway,
    private readonly appConfig: ConfigService<AppConfig, true>,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  private listarConfig(): Promise<Record<string, unknown>> {
    return this.appConfig.get('caFlags', { infer: true })?.CONFIG_GW
      ? this.configGw.listar()
      : this.configService.listar();
  }

  async cargar(reservaId: string, enlace?: EnlaceReserva): Promise<ContextoFlujo> {
    const reserva = await this.reservas.findOne({ where: { id: reservaId } });
    if (!reserva) throw DomainError.enlaceInvalido();
    const [fecha, pasajeros, firma, voucher, pagos, ajustes, lineas] = await Promise.all([
      this.fechas.findOne({ where: { id: reserva.fecha_tour_id } }),
      this.pasajeros.find({ where: { reserva_id: reserva.id }, order: { orden: 'ASC' } }),
      this.firmas.findOne({ where: { reserva_id: reserva.id, vigente: true } }),
      this.vouchers.findOne({ where: { reserva_id: reserva.id }, order: { version: 'DESC' } }),
      this.pagos.find({ where: { reserva_id: reserva.id }, order: { creado_en: 'ASC' } }),
      this.ajustes.find({ where: { reserva_id: reserva.id } }),
      this.lineasRepo.find({ where: { reserva_id: reserva.id, tipo: 'extra' } }),
    ]);
    if (!fecha) throw DomainError.enlaceInvalido();
    const tour = await this.tours.findOne({ where: { id: fecha.tour_id } });
    if (!tour) throw DomainError.enlaceInvalido();
    const [tarifas, cupos, puntos] = await Promise.all([
      this.tarifas.find({ where: { fecha_tour_id: fecha.id } }),
      this.cuposOpcion.find({ where: { fecha_tour_id: fecha.id } }),
      // Catálogo global de puntos de salida (compartido por todos los tours).
      this.puntosActivos(),
    ]);
    // Puntos del tour: la hora de recogida es la de este viaje.
    const puntosTour = await this.puntosTour.find({
      where: { tour_id: tour.id, activo: true },
      order: { orden: 'ASC' },
    });
    const formVersion = reserva.form_version_id
      ? await this.formVersions.findOne({ where: { id: reserva.form_version_id } })
      : await this.formVersions.findOne({ where: { tour_id: tour.id, estado: 'publicada' } });
    const config = await this.mapaConfig();
    const politica = tour.politica_cancelacion_id
      ? await this.politicas.findOne({ where: { id: tour.politica_cancelacion_id } })
      : null;
    const tasa = await this.tasaVigente();
    return {
      enlace: enlace ?? (await this.enlaces.findOne({ where: { reserva_id: reserva.id, estado: 'vigente' } }))!,
      reserva,
      pasajeros,
      fecha,
      tour,
      formVersion,
      tarifas,
      cupos,
      puntos,
      puntosTour,
      firma,
      voucher,
      pagos,
      ajustes,
      lineas,
      config,
      politica,
      tasa,
    };
  }

  private puntosActivos(): Promise<PuntoSalida[]> {
    // Catálogo casi estático: el panel tolera ≤60 s de rezago.
    return this.cacheEstatico.obtener('puntos:activos', 60_000, () =>
      this.puntos.find({ where: { activo: true }, order: { orden: 'ASC' } }),
    );
  }

  private mapaConfig(): Promise<Map<string, unknown>> {
    return this.cacheEstatico.obtener('config:mapa', 30_000, async () => {
      const lista = await this.listarConfig();
      return new Map(Object.entries(lista));
    });
  }

  private tasaVigente(): Promise<TasaCambio | null> {
    return this.cacheEstatico.obtener('tasa:vigente', 60_000, async () => {
      const todas = await this.tasas.find({ order: { vigente_desde: 'DESC' } });
      const ahora = this.reloj.ahora();
      return todas.find((t) => new Date(t.vigente_desde) <= ahora) ?? null;
    });
  }
}

@Injectable()
export class TypeOrmIdempotenciaGateway implements IdempotenciaGateway {
  constructor(
    @InjectRepository(Idempotencia) private readonly idempotencias: Repository<Idempotencia>,
  ) {}

  async respuesta(claveAmbito: string) {
    const existente = await this.idempotencias.findOne({ where: { clave_ambito: claveAmbito } });
    return existente ? (existente.respuesta as Record<string, unknown>) : null;
  }

  async guardar(
    claveAmbito: string,
    reservaId: string,
    endpoint: string,
    respuesta: Record<string, unknown>,
    creadoEn: Date,
  ) {
    try {
      await this.idempotencias.save(
        this.idempotencias.create({
          clave_ambito: claveAmbito,
          reserva_id: reservaId,
          endpoint,
          respuesta,
          creado_en: creadoEn,
        }),
      );
    } catch {
      // Ya existe la clave: otro request ganó la carrera. Nada que hacer.
    }
  }
}
