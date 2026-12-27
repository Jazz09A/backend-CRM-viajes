import { Injectable, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { createHash } from 'crypto';
import {
  AuditLog,
  Cliente,
  CodigoPromocional,
  CupoOpcion,
  EnlaceReserva,
  FechaTour,
  Firma,
  MetodoPago,
  NotificacionPanel,
  Pasajero,
  Pago,
  PlantillaMensaje,
  PlantillaTerminos,
  PlantillaTerminosVersion,
  PoliticaCancelacion,
  Reembolso,
  Reserva,
  ReservaAjuste,
  ReservaLinea,
  TasaCambio,
  Tarifa,
  Tour,
  TourFormVersion,
  TourPrecio,
  TourPuntoAbordaje,
  PuntoSalida,
  Usuario,
  Voucher,
} from '../../database/entities';
import type { EstadoFecha } from '../../database/entities';
import { DomainError } from '../../common/errors';
import { sha256Hex } from '../../common/crypto.util';
import { Rol } from '../../common/decorators/roles.decorator';
import { UsuarioActual } from '../../common/decorators/current-user.decorator';
import { descifrarONull, indiceDocumento } from '../../common/datos-sensibles';
import {
  aplicarOrdenYCursor,
  ColumnaOrden,
  cortarPaginaKeyset,
  decodificarCursor,
  parsearPaginacion,
} from '../../common/pagination';
import { patronBusqueda } from '../../common/sql.util';
import { CacheTtl } from '../../common/cache-ttl';
import { ArchivosService } from '../archivos/archivos.service';
import type { AppConfig } from '../../config/configuration';
import { DashboardUC } from './application/dashboard';
import { CrearReservaAdminUC } from './application/crear-reserva-admin';
import { CrudToursUC } from './application/crud-tours';
import { CrudFechasUC } from './application/crud-fechas';
import { PagosAdminUC } from './application/pagos-admin';
import { ReservasService } from '../reservas/reservas.service';
import { ReservaStateMachine } from '../reservas/reserva-state-machine';
import { PagosService } from '../pagos/pagos.service';
import { ComprobanteService } from '../pagos/comprobante.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import {
  leerEnteroConfig,
  normalizarWhatsapp,
  validarTiemposReserva,
} from '../configuracion/tiempos-reserva';
import { CuposService } from '../cupos/cupos.service';
import { FechasService } from '../fechas/fechas.service';
import { ToursService } from '../tours/tours.service';
import { CatalogoService } from '../catalogo/catalogo.service';
import { CATEGORIAS, normalizarItinerario, RANGOS_EDAD } from '../catalogo/documento';
import type { OverridesClonarTour } from '../catalogo/documento';
import { UsuariosService } from '../usuarios/usuarios.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { diasHastaCumpleanos } from '../reservas/domain/tipos';
import { asignarRolesCobro, calcularPrecioAdministrado } from '../reservas/domain/precio';
import {
  CATEGORIA_A_BE,
  CATEGORIA_A_FE,
  auditoriaPublica,
  configPublica,
  fechaPublica,
  firmaPublica,
  formularioPublico,
  metodoPagoPublico,
  notificacionPublica,
  pasajeroAdmin,
  pagoPublico,
  pasoActualDe,
  politicaPublica,
  promoPublica,
  tarifaPublica,
  terminosPublico,
  tourPublico,
  voucherPublico,
} from '../serializacion/serializers';

const iso = (d?: Date | string | null) => (d ? new Date(d).toISOString() : null);
const num = (v: unknown) => Number(v ?? 0);

/** Mapeo rol backend → código del frontend. */
const ROL_A_FE: Record<string, string> = {
  superadmin: 'SA',
  administrador: 'AD',
  operador: 'OP',
  validador: 'VAL',
  guia: 'GU',
};
const ROL_A_BE: Record<string, string> = { SA: 'superadmin', AD: 'administrador', OP: 'operador', VAL: 'validador', GU: 'guia' };

/** Tipos de documento que usa el índice ciego `documento_idx`. */
const TIPOS_DOCUMENTO = ['V', 'E', 'P', 'OTRO'] as const;

export interface PrecargaTours {
  puntos: PuntoSalida[];
  puntosPorTour: Map<string, TourPuntoAbordaje[]>;
  versionesForm: Map<string, TourFormVersion>;
  terminosPorPlantilla: Map<string, PlantillaTerminosVersion>;
}

export interface PrecargaReservas {
  fechas: Map<string, FechaTour>;
  tours: Map<string, Tour>;
  pasajeros: Map<string, Pasajero[]>;
  firmas: Map<string, Firma>;
  vouchers: Map<string, Voucher>;
  ajustes: Map<string, ReservaAjuste[]>;
  lineas: Map<string, ReservaLinea[]>;
  promos: Map<string, CodigoPromocional>;
}

@Injectable()
export class AdminFxService {
  constructor(
    @InjectRepository(Reserva) private readonly reservaRepo: Repository<Reserva>,
    @InjectRepository(Cliente) private readonly clienteRepo: Repository<Cliente>,
    @InjectRepository(EnlaceReserva) private readonly enlaces: Repository<EnlaceReserva>,
    @InjectRepository(Pasajero) private readonly pasajeros: Repository<Pasajero>,
    @InjectRepository(FechaTour) private readonly fechaRepo: Repository<FechaTour>,
    @InjectRepository(Tarifa) private readonly tarifas: Repository<Tarifa>,
    @InjectRepository(CupoOpcion) private readonly cuposOpcion: Repository<CupoOpcion>,
    @InjectRepository(Tour) private readonly tourRepo: Repository<Tour>,
    @InjectRepository(PuntoSalida) private readonly puntos: Repository<PuntoSalida>,
    @InjectRepository(TourPuntoAbordaje) private readonly puntosTour: Repository<TourPuntoAbordaje>,
    @InjectRepository(TourFormVersion) private readonly formVersions: Repository<TourFormVersion>,
    @InjectRepository(MetodoPago) private readonly metodos: Repository<MetodoPago>,
    @InjectRepository(Pago) private readonly pagoRepo: Repository<Pago>,
    @InjectRepository(Reembolso) private readonly reembolsos: Repository<Reembolso>,
    @InjectRepository(ReservaAjuste) private readonly ajustes: Repository<ReservaAjuste>,
    @InjectRepository(ReservaLinea) private readonly lineasRepo: Repository<ReservaLinea>,
    @InjectRepository(Firma) private readonly firmas: Repository<Firma>,
    @InjectRepository(Voucher) private readonly vouchers: Repository<Voucher>,
    @InjectRepository(TasaCambio) private readonly tasas: Repository<TasaCambio>,
    @InjectRepository(PlantillaTerminos) private readonly plantillasTerminos: Repository<PlantillaTerminos>,
    @InjectRepository(PlantillaTerminosVersion) private readonly terminosVersiones: Repository<PlantillaTerminosVersion>,
    @InjectRepository(PoliticaCancelacion) private readonly politicas: Repository<PoliticaCancelacion>,
    @InjectRepository(PlantillaMensaje) private readonly plantillas: Repository<PlantillaMensaje>,
    @InjectRepository(CodigoPromocional) private readonly promos: Repository<CodigoPromocional>,
    @InjectRepository(Usuario) private readonly usuarios: Repository<Usuario>,
    @InjectRepository(AuditLog) private readonly auditoriaRepo: Repository<AuditLog>,
    @InjectRepository(NotificacionPanel) private readonly notificacionRepo: Repository<NotificacionPanel>,
    private readonly reservasService: ReservasService,
    private readonly pagosService: PagosService,
    private readonly stateMachine: ReservaStateMachine,
    private readonly configService: ConfiguracionService,
    private readonly cupos: CuposService,
    private readonly fechasService: FechasService,
    private readonly toursService: ToursService,
    private readonly catalogoService: CatalogoService,
    private readonly usuariosService: UsuariosService,
    private readonly archivosService: ArchivosService,
    private readonly vouchersService: VouchersService,
    private readonly comprobanteService: ComprobanteService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly dashboardUC: DashboardUC,
    private readonly crearReservaAdminUC: CrearReservaAdminUC,
    private readonly crudToursUC: CrudToursUC,
    private readonly crudFechasUC: CrudFechasUC,
    private readonly pagosAdminUC: PagosAdminUC,
  ) {}

  private readonly cacheEstatico = new CacheTtl();

  /** Limpia el caché TTL de datos estáticos (tests). */
  limpiarCacheEstatico(): void {
    this.cacheEstatico.limpiar();
  }

  /** Invalida sólo el caché de versiones de formulario (publicar/guardar). */
  limpiarCacheForm(): void {
    this.cacheEstatico.limpiar('form:versiones');
  }

  // =========================================================================
  // Serializers admin → contrato frontend
  // =========================================================================

  private usuarioFe(u: {
    id: string;
    nombre: string;
    correo: string;
    roles?: string[];
    dos_fa_activo?: boolean;
    activo?: boolean;
    debe_cambiar_password?: boolean;
  }) {
    return {
      id: u.id,
      nombre: u.nombre,
      correo: u.correo,
      rol: ROL_A_FE[u.roles?.[0] ?? ''] ?? 'OP',
      dos_factores_activo: u.dos_fa_activo,
      activo: u.activo,
      debe_cambiar_password: u.debe_cambiar_password,
    };
  }

  private async contextoReserva(r: Reserva) {
    const [fecha, pasajeros, firma, voucher, ajustes, lineas] = await Promise.all([
      this.fechaRepo.findOne({ where: { id: r.fecha_tour_id } }),
      this.pasajeros.find({ where: { reserva_id: r.id }, order: { orden: 'ASC' } }),
      this.firmas.findOne({ where: { reserva_id: r.id, vigente: true }, order: { creado_en: 'DESC' } }),
      this.vouchers.findOne({ where: { reserva_id: r.id }, order: { creado_en: 'DESC' } }),
      this.ajustes.find({ where: { reserva_id: r.id, anulado_en: IsNull() } }),
      this.lineasRepo.find({ where: { reserva_id: r.id, tipo: 'extra' }, order: { creado_en: 'ASC' } }),
    ]);
    const tour = fecha ? await this.tourRepo.findOne({ where: { id: fecha.tour_id } }) : null;
    return { fecha, pasajeros, firma, voucher, ajustes, lineas, tour };
  }

  private static agruparPor<T>(filas: T[], clave: (f: T) => string): Map<string, T[]> {
    const mapa = new Map<string, T[]>();
    for (const f of filas) {
      const k = clave(f);
      const lista = mapa.get(k);
      if (lista) lista.push(f);
      else mapa.set(k, [f]);
    }
    return mapa;
  }

  private static primerPor<T>(filas: T[], clave: (f: T) => string): Map<string, T> {
    const mapa = new Map<string, T>();
    for (const f of filas) {
      const k = clave(f);
      if (!mapa.has(k)) mapa.set(k, f);
    }
    return mapa;
  }

  private contextoDesdePrecarga(r: Reserva, pre: PrecargaReservas) {
    const fecha = pre.fechas.get(r.fecha_tour_id) ?? null;
    return {
      fecha,
      pasajeros: pre.pasajeros.get(r.id) ?? [],
      firma: pre.firmas.get(r.id) ?? null,
      voucher: pre.vouchers.get(r.id) ?? null,
      ajustes: pre.ajustes.get(r.id) ?? [],
      lineas: pre.lineas.get(r.id) ?? [],
      tour: fecha ? (pre.tours.get(fecha.tour_id) ?? null) : null,
    };
  }

  /** Precarga en batch (IN) de todo el contexto que `reservaFe` necesita por fila. */
  async precargarReservas(reservas: Reserva[]): Promise<PrecargaReservas> {
    const ids = reservas.map((r) => r.id);
    const fechaIds = [...new Set(reservas.map((r) => r.fecha_tour_id).filter(Boolean))];
    const [fechas, pasajeros, firmas, vouchers, ajustes, lineas] = await Promise.all([
      fechaIds.length
        ? this.fechaRepo.find({ where: { id: In(fechaIds) } })
        : Promise.resolve([] as FechaTour[]),
      ids.length
        ? this.pasajeros.find({ where: { reserva_id: In(ids) }, order: { orden: 'ASC' } })
        : Promise.resolve([] as Pasajero[]),
      ids.length
        ? this.firmas.find({ where: { reserva_id: In(ids), vigente: true }, order: { creado_en: 'DESC' } })
        : Promise.resolve([] as Firma[]),
      ids.length
        ? this.vouchers.find({ where: { reserva_id: In(ids) }, order: { creado_en: 'DESC' } })
        : Promise.resolve([] as Voucher[]),
      ids.length
        ? this.ajustes.find({ where: { reserva_id: In(ids), anulado_en: IsNull() } })
        : Promise.resolve([] as ReservaAjuste[]),
      ids.length
        ? this.lineasRepo.find({ where: { reserva_id: In(ids), tipo: 'extra' }, order: { creado_en: 'ASC' } })
        : Promise.resolve([] as ReservaLinea[]),
    ]);
    const tourIds = [...new Set(fechas.map((f) => f.tour_id))];
    const promoIds = [
      ...new Set(
        ajustes
          .filter((a) => a.origen === 'promo' && a.tipo === 'descuento' && a.codigo_promocional_id)
          .map((a) => a.codigo_promocional_id as string),
      ),
    ];
    const [toursRows, promosRows] = await Promise.all([
      tourIds.length
        ? this.tourRepo.find({ where: { id: In(tourIds) } })
        : Promise.resolve([] as Tour[]),
      promoIds.length
        ? this.promos.find({ where: { id: In(promoIds) } })
        : Promise.resolve([] as CodigoPromocional[]),
    ]);
    return {
      fechas: new Map(fechas.map((f) => [f.id, f])),
      tours: new Map(toursRows.map((t) => [t.id, t])),
      pasajeros: AdminFxService.agruparPor(pasajeros, (p) => p.reserva_id),
      firmas: AdminFxService.primerPor(firmas, (f) => f.reserva_id),
      vouchers: AdminFxService.primerPor(vouchers, (v) => v.reserva_id),
      ajustes: AdminFxService.agruparPor(ajustes, (a) => a.reserva_id),
      lineas: AdminFxService.agruparPor(lineas, (l) => l.reserva_id),
      promos: new Map(promosRows.map((p) => [p.id, p])),
    };
  }

  /** Reserva en formato frontend (datos sensibles enmascarados). */
  async reservaFe(
    r: Reserva,
    opts: { conDetalle?: boolean; pre?: PrecargaReservas } = {},
  ): Promise<Record<string, unknown>> {
    const { fecha, pasajeros, firma, voucher, ajustes, lineas, tour } = opts.pre
      ? this.contextoDesdePrecarga(r, opts.pre)
      : await this.contextoReserva(r);
    const fechaSalida = fecha?.fecha_salida ?? '';
    const total = num(r.total_usd);
    const neto = num(r.aprobado_usd) - num(r.reembolsado_usd);
    const saldo = Math.max(0, total - neto).toFixed(2);
    const titular = pasajeros.find((p) => p.es_titular);
    const cumpleanos = fechaSalida
      ? pasajeros.flatMap((p) => {
          const nacimiento = descifrarONull(p.fecha_nacimiento_enc);
          const dias = nacimiento ? diasHastaCumpleanos(nacimiento, fechaSalida) : null;
          return dias !== null && Math.abs(dias) <= 6
            ? [
                {
                  pasajero_ref: p.ref_cliente ?? p.id,
                  nombre: p.nombre,
                  es_titular: p.es_titular,
                  dias,
                },
              ]
            : [];
        })
      : [];
    const promoAjuste = ajustes.find((a) => a.origen === 'promo' && a.tipo === 'descuento');
    let promocion: Record<string, unknown> | null = null;
    if (promoAjuste?.codigo_promocional_id) {
      const promo = opts.pre
        ? (opts.pre.promos.get(promoAjuste.codigo_promocional_id) ?? null)
        : await this.promos.findOne({ where: { id: promoAjuste.codigo_promocional_id } });
      if (promo) {
        promocion = {
          codigo: promo.codigo,
          tipo: promo.tipo,
          valor: num(promo.valor),
          descuento_usd: String(promoAjuste.monto_usd),
        };
      }
    }
    const pagos = opts.conDetalle ? await this.pagosDeReserva(r.id) : [];
    const out: Record<string, unknown> = {
      id: r.id,
      codigo: r.codigo ?? r.ref_corta,
      ref_corta: r.ref_corta,
      tour_id: tour?.id ?? '',
      fecha_tour_id: r.fecha_tour_id,
      formulario_id: r.form_version_id ?? '',
      estado: r.estado,
      estado_pago: r.estado_pago,
      pasajeros: pasajeros.map((p) =>
        opts.conDetalle
          ? this.pasajeroDetalle(p)
          : (pasajeroAdmin(p) as Record<string, unknown>),
      ),
      respuestas_globales: (r.respuestas_globales ?? {}) as Record<string, unknown>,
      cumpleanos,
      total_usd: (r.total_usd ?? '0.00').toString(),
      subtotal_usd: (r.subtotal_usd ?? '0.00').toString(),
      adicionales_usd: (r.adicionales_usd ?? '0.00').toString(),
      descuentos_usd: (r.descuentos_usd ?? '0.00').toString(),
      saldo_usd: saldo,
      precio_lineas: lineas.map((l) => ({
        id: l.id,
        concepto: l.concepto,
        cantidad: l.cantidad,
        precio_unit_usd: String(l.precio_unit_usd),
        subtotal_usd: String(l.subtotal_usd),
      })),
      precio_ajustes: ajustes.map((a) => ({
        id: a.id,
        tipo: a.tipo,
        monto_usd: String(a.monto_usd),
        origen: a.origen,
        motivo: a.motivo,
      })),
      desglose: (r.desglose ?? null) as Record<string, unknown> | null,
      tasa_aplicada: null,
      expira_en: iso(r.expira_en),
      version: r.version,
      paso_actual: pasoActualDe(r),
      ...(r.referencia_interna ? { referencia_interna: r.referencia_interna } : {}),
      ...(r.requiere_accion || r.requiere_accion_motivo
        ? { requiere_accion: r.requiere_accion_motivo ?? 'Acción requerida' }
        : {}),
      ...(r.estado === 'cancelada' || r.estado === 'expirada'
        ? { motivo_cierre: r.estado === 'expirada' ? 'expiracion' : (r.cancelacion_origen ?? 'agencia') }
        : {}),
      ...(r.terminos_version_id || firma?.terminos_version_id
        ? { terminos_version_id: r.terminos_version_id ?? firma?.terminos_version_id }
        : {}),
      ...(firma
        ? {
            firma: {
              ...firmaPublica(firma),
              ...(opts.conDetalle ? await this.firmaImagenAdmin(firma) : {}),
            },
          }
        : {}),
      ...(voucher
        ? { voucher: voucherPublico(voucher, '', r.verif_token ?? '') }
        : {}),
      ...(promocion ? { promocion } : {}),
      creado_en: iso(r.creado_en) ?? new Date().toISOString(),
      ultima_actividad_en: iso(r.ultima_actividad_en) ?? new Date().toISOString(),
      tour_nombre: tour?.nombre ?? '',
      fecha_salida: fechaSalida || null,
      hora_salida: fecha?.hora_salida ?? null,
      unidad_precio: fecha?.unidad_precio ?? tour?.unidad_precio ?? 'por_persona',
      titular_nombre: titular?.nombre ?? '',
      titular: titular ? (opts.conDetalle ? this.pasajeroDetalle(titular) : (pasajeroAdmin(titular) as Record<string, unknown>)) : null,
      acompanantes: pasajeros
        .filter((p) => !p.es_titular)
        .map((p) => (opts.conDetalle ? this.pasajeroDetalle(p) : (pasajeroAdmin(p) as Record<string, unknown>))),
      respuestas: (r.respuestas_globales ?? {}) as Record<string, unknown>,
      created_at: iso(r.creado_en) ?? undefined,
      updated_at: iso(r.actualizado_en) ?? undefined,
    };
    if (opts.conDetalle) {
      out.pagos = pagos;
      out.tour = tour ? await this.tourFe(tour) : null;
      out.fecha = fecha ? await this.fechaFe(fecha) : null;
      out.terminos = await this.terminosVersionFe(r.terminos_version_id ?? firma?.terminos_version_id ?? null);
      out.auditoria = await this.auditoriaDe('reserva', r.id);
    }
    return out;
  }

  /**
   * URL firmada de la imagen de la firma del cliente (panel admin).
   *
   * El archivo puede faltar en el storage (p. ej. se perdió en un redeploy
   * del contenedor): se responde `imagen_disponible: false` para que el panel
   * avise en vez de mostrar una imagen rota.
   */
  private async firmaImagenAdmin(
    firma: Firma,
  ): Promise<{ imagen_url: string; imagen_disponible: boolean }> {
    if (!firma.archivo_id) return { imagen_url: '', imagen_disponible: false };
    try {
      if (!(await this.archivosService.existe(firma.archivo_id))) {
        return { imagen_url: '', imagen_disponible: false };
      }
      const url = await this.archivosService.obtenerUrlFirmada(firma.archivo_id);
      return { imagen_url: url, imagen_disponible: Boolean(url) };
    } catch {
      return { imagen_url: '', imagen_disponible: false };
    }
  }

  /** Versión admin con datos descifrados (solo ficha de reserva). */
  private pasajeroDetalle(p: Pasajero): Record<string, unknown> {
    const base = pasajeroAdmin(p) as Record<string, unknown>;
    return {
      ...base,
      documento: descifrarONull(p.documento_enc) || String(base.documento ?? ''),
      fecha_nacimiento: descifrarONull(p.fecha_nacimiento_enc),
      documento_enmascarado: base.documento_enmascarado ?? null,
      // Foto del documento de identidad: sólo el id; la imagen se sirve con
      // URL firmada (`GET /archivos/:id/url`) y queda auditada.
      documento_imagen_id: p.documento_imagen_id ?? null,
    };
  }

  private async pagosDeReserva(reservaId: string): Promise<Record<string, unknown>[]> {
    const lista = await this.pagoRepo.find({ where: { reserva_id: reservaId }, order: { creado_en: 'ASC' } });
    const claves = await this.clavesMetodo();
    return Promise.all(lista.map(async (p) => this.pagoFe(p, claves)));
  }

  async clavesMetodo(): Promise<Map<string, string>> {
    const todos = await this.metodos.find();
    return new Map(todos.map((m) => [m.id, m.clave]));
  }

  async pagoFe(p: Pago, claves?: Map<string, string>): Promise<Record<string, unknown>> {
    const mapa = claves ?? (await this.clavesMetodo());
    const fe = pagoPublico(p, mapa.get(p.metodo_id) ?? 'transferencia');
    if (p.comprobante_archivo_id) {
      fe.comprobante_url = `/api/v1/archivos/${p.comprobante_archivo_id}`;
    }
    fe.recibo_disponible = Boolean(p.recibo_archivo_id);
    return fe;
  }

  private puntosActivos(): Promise<PuntoSalida[]> {
    // Catálogo casi estático: TTL corto; la escritura invalida por TTL, no por evento.
    return this.cacheEstatico.obtener('puntos:activos', 60_000, () =>
      this.puntos.find({ where: { activo: true }, order: { orden: 'ASC' } }),
    );
  }

  async precargarTours(tours: Tour[]): Promise<PrecargaTours> {
    const ids = tours.map((t) => t.id);
    const plantillaIds = [
      ...new Set(tours.map((t) => t.plantilla_terminos_id).filter((x): x is string => Boolean(x))),
    ];
    const [puntos, puntosRows, versionesForm, terminosRows] = await Promise.all([
      this.puntosActivos(),
      ids.length
        ? this.puntosTour.find({
            where: { tour_id: In(ids), activo: true },
            order: { orden: 'ASC' },
          })
        : Promise.resolve([] as TourPuntoAbordaje[]),
      this.ultimasVersionesForm(),
      plantillaIds.length
        ? this.terminosVersiones.find({
            where: { plantilla_id: In(plantillaIds), estado: 'publicada' },
            order: { version: 'DESC' },
          })
        : Promise.resolve([] as PlantillaTerminosVersion[]),
    ]);
    const terminosPorPlantilla = new Map<string, PlantillaTerminosVersion>();
    for (const v of terminosRows) {
      if (!terminosPorPlantilla.has(v.plantilla_id)) terminosPorPlantilla.set(v.plantilla_id, v);
    }
    return {
      puntos,
      puntosPorTour: AdminFxService.agruparPor(puntosRows, (p) => p.tour_id),
      versionesForm,
      terminosPorPlantilla,
    };
  }

  async tourFe(t: Tour, pre?: PrecargaTours): Promise<Record<string, unknown>> {
    // Los puntos de salida son un catálogo global (Guatire, Guarenas,
    // Caracas…), pero **la hora de recogida es la de cada tour**: el mismo
    // punto se recoge a distinta hora según el viaje.
    const ctx = pre ?? (await this.precargarTours([t]));
    const puntosTour = ctx.puntosPorTour.get(t.id) ?? [];
    const version = ctx.versionesForm.get(t.id);
    const termVersion = t.plantilla_terminos_id
      ? (ctx.terminosPorPlantilla.get(t.plantilla_terminos_id) ?? null)
      : null;
    const base = tourPublico(t, ctx.puntos, version?.id ?? null, termVersion?.id ?? null, puntosTour);
    return {
      ...base,
      clave: t.clave ?? '',
      familia: t.familia ?? '',
      duracion_dias: t.duracion_dias ?? null,
      duracion_noches: t.duracion_noches ?? null,
      hora_salida: t.hora_salida ?? '',
      cupos: t.cupos ?? null,
      unidad_precio: t.unidad_precio ?? 'por_persona',
      reserva_usd: t.reserva_usd === null || t.reserva_usd === undefined ? null : Number(t.reserva_usd),
      notas: t.notas ?? [],
      requiere_autorizacion_menores: t.requiere_autorizacion_menores,
      documento_menores: t.documento_menores,
      max_pasajeros_reserva: t.max_pasajeros_reserva ?? null,
      version: t.version,
    };
  }

  async fechasConCupos(fechas: FechaTour[]): Promise<Record<string, unknown>[]> {
    const ids = fechas.map((f) => f.id);
    const cupos = ids.length ? await this.cuposOpcion.find({ where: { fecha_tour_id: In(ids) } }) : [];
    const porFecha = AdminFxService.agruparPor(cupos, (c) => c.fecha_tour_id);
    return fechas.map((f) => fechaPublica(f, porFecha.get(f.id) ?? []));
  }

  async fechaFe(f: FechaTour): Promise<Record<string, unknown>> {
    return (await this.fechasConCupos([f]))[0];
  }

  ultimasVersionesForm(): Promise<Map<string, TourFormVersion>> {
    // TTL corto: una versión nueva tarda ≤30 s en verse en listados (aceptable en panel).
    return this.cacheEstatico.obtener('form:versiones', 30_000, async () => {
      const versiones = await this.formVersions.find({ order: { creado_en: 'DESC' } });
      const mapa = new Map<string, TourFormVersion>();
      for (const v of versiones) {
        if (!mapa.has(v.tour_id)) mapa.set(v.tour_id, v);
      }
      return mapa;
    });
  }

  private async terminosVersionFe(id: string | null): Promise<Record<string, unknown> | null> {
    if (!id) return null;
    const v = await this.terminosVersiones.findOne({ where: { id } });
    if (!v) return null;
    const p = await this.plantillasTerminos.findOne({ where: { id: v.plantilla_id } });
    return terminosPublico(v, p);
  }

  private async auditoriaDe(entidad: string, entidadId: string): Promise<Record<string, unknown>[]> {
    const filas = await this.auditoriaRepo.find({
      where: { entidad, entidad_id: entidadId },
      order: { id: 'DESC' },
      take: 100,
    });
    const nombres = await this.nombresUsuarios(filas.map((f) => f.usuario_id).filter(Boolean) as string[]);
    return filas.map((f) => auditoriaPublica(f, f.usuario_id ? nombres.get(f.usuario_id) : undefined));
  }

  private async nombresUsuarios(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const usuarios = await this.usuarios.find({ where: { id: In(ids) } });
    return new Map(usuarios.map((u) => [u.id, u.nombre]));
  }

  // =========================================================================
  // Dashboard
  // =========================================================================

  async dashboard() {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_DASHBOARD) {
      return this.dashboardUC.ejecutar();
    }
    const ahora = new Date();
    const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    const inicio12 = new Date(ahora.getFullYear(), ahora.getMonth() - 11, 1);
    const limiteExpira = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    const [resumenRows, fechas, pagos12, porExpirar] = await Promise.all([
      this.reservaRepo
        .createQueryBuilder('r')
        .select('r.estado', 'estado')
        .addSelect('COUNT(*)', 'n')
        .addSelect("MIN(CASE WHEN r.estado = 'pendiente_pago' THEN r.creado_en END)", 'min_pendiente')
        .groupBy('r.estado')
        .getRawMany<{ estado: string; n: string | number; min_pendiente: string | Date | null }>(),
      this.fechaRepo.find({ where: { estado: 'publicada' }, order: { fecha_salida: 'ASC' } }),
      this.pagoRepo
        .createQueryBuilder('p')
        .select('p.reserva_id', 'reserva_id')
        .addSelect('p.monto_usd_equivalente', 'monto')
        .addSelect('p.validado_en', 'validado_en')
        .where('p.estado = :e', { e: 'aprobado' })
        .andWhere('p.validado_en >= :d', { d: inicio12.toISOString() })
        .getRawMany<{ reserva_id: string; monto: string | number; validado_en: string | Date | null }>(),
      this.reservaRepo
        .createQueryBuilder('r')
        .where('r.expira_en IS NOT NULL')
        .andWhere('r.expira_en < :limite', { limite: limiteExpira })
        .andWhere('r.estado NOT IN (:...est)', {
          est: ['confirmada', 'completada', 'cancelada', 'expirada'],
        })
        .orderBy('r.expira_en', 'ASC')
        .take(5)
        .getMany(),
    ]);

    const porEstado = new Map<string, number>();
    let pendientesTotal = 0;
    let minPendiente: string | Date | null = null;
    for (const row of resumenRows) {
      porEstado.set(row.estado, num(row.n));
      if (row.estado === 'pendiente_pago') {
        pendientesTotal = num(row.n);
        minPendiente = row.min_pendiente;
      }
    }

    const proximas = fechas.slice(0, 6);
    const tourIds = [...new Set(proximas.map((f) => f.tour_id))];
    const toursRows = tourIds.length ? await this.tourRepo.find({ where: { id: In(tourIds) } }) : [];
    const tourPorId = new Map(toursRows.map((t) => [t.id, t.nombre]));
    const ocupacion = proximas.map((f) => ({
      fecha_tour_id: f.id,
      tour: tourPorId.get(f.tour_id) ?? 'Tour',
      fecha: f.fecha_salida,
      hora: f.hora_salida,
      vendidos: f.cupos_vendidos,
      retenidos: f.cupos_retenidos,
      total: f.cupos_total + (f.sobrecupo_autorizado ?? 0),
    }));

    // Reservas firmadas que esperan que la agencia las confirme (ya no existe
    // la cola de pagos por validar).
    const masAntiguo = minPendiente
      ? Math.max(0, Math.round((Date.now() - new Date(minPendiente).getTime()) / 60000))
      : 0;

    const inicioMesTime = inicioMes.getTime();
    let ingresos = 0;
    const porMes = new Map<string, { total_usd: number; reservas: Set<string> }>();
    for (const p of pagos12) {
      const cuando = p.validado_en ? new Date(p.validado_en) : null;
      if (!cuando || Number.isNaN(cuando.getTime())) continue;
      const monto = num(p.monto);
      if (cuando.getTime() >= inicioMesTime) ingresos += monto;
      const mes = `${cuando.getFullYear()}-${String(cuando.getMonth() + 1).padStart(2, '0')}`;
      const actual = porMes.get(mes) ?? { total_usd: 0, reservas: new Set<string>() };
      actual.total_usd += monto;
      actual.reservas.add(p.reserva_id);
      porMes.set(mes, actual);
    }
    const ventas_por_mes: { mes: string; total_usd: string; reservas: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(inicio12.getFullYear(), inicio12.getMonth() + i, 1);
      const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const datos = porMes.get(mes);
      ventas_por_mes.push({
        mes,
        total_usd: (datos?.total_usd ?? 0).toFixed(2),
        reservas: datos?.reservas.size ?? 0,
      });
    }

    const atencion: Record<string, unknown>[] = [];
    const porConfirmarLista = await this.reservaRepo.find({
      where: { estado: 'pendiente_pago' },
      order: { creado_en: 'ASC' },
      take: 10,
    });
    for (const r of porConfirmarLista) {
      atencion.push({
        id: r.id,
        tipo: 'reserva',
        titulo: `Reserva por confirmar — ${r.ref_corta}`,
        detalle: 'La reserva está lista para confirmarse (firma registrada).',
        entidad_id: r.id,
        severidad: 'media',
      });
    }
    for (const r of porExpirar) {
      atencion.push({
        id: r.id,
        tipo: 'reserva',
        titulo: `Reserva por expirar — ${r.ref_corta}`,
        detalle: 'El enlace vence pronto sin confirmación de pago.',
        entidad_id: r.id,
        severidad: 'media',
      });
    }

    return {
      reservas_por_estado: [...porEstado.entries()].map(([estado, total]) => ({ estado, total })),
      ocupacion_proximas: ocupacion,
      por_confirmar: [{ total: pendientesTotal, mas_antiguo_min: masAntiguo }],
      ingresos_mes_usd: ingresos.toFixed(2),
      ventas_por_mes,
      requiere_atencion: atencion,
    };
  }

  // =========================================================================
  // Reservas
  // =========================================================================

  async reservas(f: Record<string, string | undefined>) {
    const orden: ColumnaOrden[] = [
      { campo: 'creado_en', dir: 'DESC' },
      { campo: 'id', dir: 'DESC' },
    ];
    const qb = this.reservaRepo.createQueryBuilder('r');
    if (f.tour_id) {
      const fechasIds = (await this.fechaRepo.find({ where: { tour_id: f.tour_id } })).map((x) => x.id);
      if (!fechasIds.length) return { items: [], next_cursor: null, total: 0 };
      qb.andWhere('r.fecha_tour_id IN (:...fids)', { fids: fechasIds });
    }
    if (f.fecha_tour_id) qb.andWhere('r.fecha_tour_id = :fid', { fid: f.fecha_tour_id });
    if (f.estado) qb.andWhere('r.estado IN (:...est)', { est: f.estado.split(',') });
    if (f.estado_pago) qb.andWhere('r.estado_pago IN (:...eps)', { eps: f.estado_pago.split(',') });
    if (f.busqueda || f.q) {
      // LOWER+LIKE: ILIKE portable (SQLite no tiene ILIKE). Incluye al titular.
      const q = patronBusqueda(f.busqueda ?? f.q ?? '');
      qb.andWhere(
        `(LOWER(r.ref_corta) LIKE :q OR LOWER(r.codigo) LIKE :q OR LOWER(r.referencia_interna) LIKE :q OR LOWER(r.correo_verificado) LIKE :q
          OR EXISTS (SELECT 1 FROM pasajero pt WHERE pt.reserva_id = r.id AND pt.es_titular = :titular
                     AND (LOWER(pt.nombre) LIKE :q OR pt.documento_ultimos4 LIKE :q)))`,
        { q, titular: true },
      );
    }
    if (f.por_expirar === 'true' || f.por_expirar === '1') {
      qb.andWhere('r.expira_en IS NOT NULL').andWhere('r.expira_en < :limite', {
        limite: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
      });
    }
    if (f.requiere_accion === 'true' || f.requiere_accion === '1') {
      qb.andWhere('r.requiere_accion = :requiereAccion', { requiereAccion: true });
    }
    const { limite, cursor } = parsearPaginacion({ limite: f.limite, cursor: f.cursor });
    const total = await qb.getCount();
    aplicarOrdenYCursor(qb, 'r', orden, decodificarCursor(cursor));
    const filas = await qb.take(limite + 1).getMany();
    const { datos, siguiente_cursor } = cortarPaginaKeyset(filas, limite, orden);
    const pre = await this.precargarReservas(datos);
    const items = await Promise.all(datos.map((r) => this.reservaFe(r, { pre })));
    return { items, next_cursor: siguiente_cursor, total };
  }

  async reservaDetalle(id: string) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    return this.reservaFe(r, { conDetalle: true });
  }

  async tablero(fechaTourId?: string) {
    const qb = this.reservaRepo.createQueryBuilder('r').orderBy('r.creado_en', 'DESC').take(200);
    if (fechaTourId) qb.andWhere('r.fecha_tour_id = :fid', { fid: fechaTourId });
    const rows = await qb.getMany();
    const pre = await this.precargarReservas(rows);
    const items = await Promise.all(rows.map((r) => this.reservaFe(r, { pre })));
    const estados = ['enlace_creado', 'en_registro', 'pendiente_firma', 'pendiente_pago', 'pago_en_verificacion', 'confirmada', 'completada', 'cancelada', 'expirada'];
    return {
      columnas: estados.map((estado) => ({
        estado,
        total: items.filter((i) => i.estado === estado).length,
        reservas: items.filter((i) => i.estado === estado),
      })),
    };
  }

  async crearReserva(
    body: {
      fecha_tour_id: string;
      referencia_interna?: string;
      estimated_pasajeros?: number;
      /** Cargos extra iniciales (toldos, servicios…). Se persisten como `reserva_linea`. */
      lineas?: { id?: string; concepto: string; cantidad: number; precio_unit_usd: string }[];
/** Descuentos/recargos iniciales con motivo. Se persisten como `reserva_ajuste`. */
      ajustes?: { id?: string; tipo: 'descuento' | 'recargo'; monto_usd: string; motivo: string }[];
      /** Justificación obligatoria (mín. 10 caracteres) si hay pagos registrados y el total cambia. */
      justificacion?: string;
      /**
       * Pago registrado al crear el enlace: la reserva nace pagada y el
       * cliente sólo completa el registro y descarga el voucher.
       */
      pago?: {
        metodo_clave: string;
        monto: string;
        moneda?: string;
        fecha_pago?: string;
        referencia?: string;
        nota?: string;
      };
    },
    usuarioId: string,
  ) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_RESERVA) {
      return this.crearReservaAdminUC.ejecutar(body, usuarioId);
    }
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

    const resp = await this.reservasService.crear(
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
      precio = (await this.guardarPrecio(
        creada.id,
        { motivo: motivoAlta, lineas, ajustes, justificacion: justificacionAlta },
        usuarioId,
      )) as Record<string, unknown>;
    }

    // Pago al crear el enlace: se registra aprobado (misma validación,
    // anti-duplicado y recálculo que el pago manual del panel). Si el monto
    // supera el total, se rechaza y la reserva queda sin pago.
    await this.registrarPagoReserva(creada.id, body.pago, usuarioId);

    // `guardarPrecio` incrementa `version` y recalcula totales; se releen.
    const actualizada = (await this.reservaRepo.findOne({ where: { id: creada.id } })) ?? creada;
    const reserva = await this.reservaFe(actualizada);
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

  async regenerarEnlace(id: string, usuarioId: string) {
    const resp = await this.reservasService.regenerarEnlace(id, usuarioId);
    const enlace = (resp as { enlace?: { url?: string } }).enlace;
    return { enlace: enlace?.url ?? `/r/${(resp as { token?: string }).token ?? ''}` };
  }

  async revocarEnlace(id: string, _motivo: string, usuarioId: string) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    await this.enlaces.update(
      { reserva_id: id, estado: In(['vigente', 'usado']) },
      { estado: 'revocado', revocado_en: new Date(), revocado_por: usuarioId },
    );
    return { ok: true };
  }

  async extenderHold(id: string, horas: number, motivo: string, usuarioId: string) {
    const detalle = await this.reservasService.extenderHold(id, horas, motivo, usuarioId);
    const r = detalle as unknown as Reserva;
    return { expira_en: iso(r.expira_en) };
  }

  async editarReserva(id: string, body: { motivo: string; cambios: Record<string, unknown> }, usuarioId: string) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    if (typeof body.cambios.referencia_interna === 'string') {
      r.referencia_interna = body.cambios.referencia_interna;
    }
    r.version += 1;
    await this.reservaRepo.save(r);
    await this.auditoriaRepo.save(
      this.auditoriaRepo.create({
        ocurrido_en: new Date(),
        actor_tipo: 'usuario',
        usuario_id: usuarioId,
        entidad: 'reserva',
        entidad_id: id,
        accion: 'reserva.editada',
        valor_anterior: null,
        valor_nuevo: { cambios: body.cambios, motivo: body.motivo },
      }),
    );
    return { ok: true };
  }

  /**
   * PUT /adminfx/reservas/:id/precio — precio 100% administrado.
   * Reemplaza las líneas extra (toldos y cargos) y los ajustes manuales de la
   * reserva, recalcula los totales con las tarifas reales y audita el cambio.
   */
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
    const metodo = await this.metodos.findOne({
      where: { clave: String(pago.metodo_clave), activo: true },
    });
    if (!metodo) {
      throw DomainError.validacion('Elige un método de pago activo', [
        { campo: 'pago.metodo_clave', codigo: 'VALIDACION', mensaje: 'Método de pago no disponible.' },
      ]);
    }
  }

  async guardarPrecio(
    id: string,
    body: {
      motivo: string;
      /** Obligatoria (mín. 10 caracteres) si hay pagos registrados y cambia el total. */
      justificacion?: string;
      lineas?: { id?: string; concepto: string; cantidad: number; precio_unit_usd: string }[];
      ajustes?: { id?: string; tipo: 'descuento' | 'recargo'; monto_usd: string; motivo: string }[];
    },
    usuarioId: string,
  ) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    if (['cancelada', 'expirada', 'completada'].includes(r.estado)) {
      throw DomainError.transicionInvalida('No se puede editar el precio de una reserva cerrada');
    }

    // Con pagos registrados el total queda congelado salvo justificación
    // explícita: si se modificara sin ella, el voucher mostraría un importe
    // distinto al que el titular pagó y el `esperado_usd` del pago quedaría
    // desfasado.
    const pagos = await this.pagoRepo.find({ where: { reserva_id: id } });
    const registrados = pagos.filter((p) => !['anulado', 'rechazado'].includes(p.estado));

    const motivo = String(body.motivo ?? '').trim();
    this.validarPrecio(body, motivo);

    const lineasIn = Array.isArray(body.lineas) ? body.lineas : [];
    const ajustesIn = Array.isArray(body.ajustes) ? body.ajustes : [];

    // ¿El total cambia? (la base de tarifas y pasajeros no se toca aquí).
    if (registrados.length) {
      const [pasajeros, tarifas, fecha] = await Promise.all([
        this.pasajeros.find({ where: { reserva_id: id }, order: { orden: 'ASC' } }),
        this.tarifas.find({ where: { fecha_tour_id: r.fecha_tour_id } }),
        this.fechaRepo.findOne({ where: { id: r.fecha_tour_id } }),
      ]);
      const calculo = calcularPrecioAdministrado({
        pasajeros: pasajeros.map((p) => ({ categoria: CATEGORIA_A_FE(p.categoria), ref: p.ref_cliente ?? p.id, etiqueta: p.nombre })),
        tarifas: tarifas.map((t) => ({
          categoria: CATEGORIA_A_FE(t.categoria),
          precio_usd: String(t.precio_usd),
          ...(t.precio_individual_usd ? { precio_individual_usd: String(t.precio_individual_usd) } : {}),
        })),
        unidad_precio: fecha?.unidad_precio ?? 'por_persona',
        lineas: lineasIn.map((l) => ({
          concepto: l.concepto,
          cantidad: l.cantidad,
          precio_unit_usd: l.precio_unit_usd,
        })),
        ajustes: ajustesIn.map((a) => ({
          tipo: a.tipo,
          monto_usd: a.monto_usd,
          motivo: a.motivo,
        })),
      });
      const cambiaTotal = Math.abs(Number(calculo.total_usd) - num(r.total_usd)) > 0.005;
      const justificacion = String(body.justificacion ?? '').trim();
      if (cambiaTotal && justificacion.length < 10) {
        const completo = num(r.total_usd) - (num(r.aprobado_usd) - num(r.reembolsado_usd)) <= 0.005;
        throw DomainError.validacion(
          completo
            ? 'La reserva tiene el pago completo: para modificar el precio hay que escribir una justificación.'
            : 'La reserva tiene pagos registrados: para modificar el precio hay que escribir una justificación.',
          [
            {
              campo: 'justificacion',
              codigo: 'PAGOS_REGISTRADOS',
              mensaje: 'Escribe una justificación (mínimo 10 caracteres).',
            },
          ],
        );
      }
    }

    const resultado = await this.reservaRepo.manager.transaction(async (em) => {
      const lineasActivas = await em.find(ReservaLinea, { where: { reserva_id: id, tipo: 'extra' } });
      const ajustesActivos = await em.find(ReservaAjuste, {
        where: { reserva_id: id, origen: 'manual', anulado_en: IsNull() },
      });

      // Líneas extra: upsert por id, borrar las omitidas.
      const idsLineas = new Set(lineasIn.map((l) => l.id).filter((x): x is string => Boolean(x)));
      const aBorrarL = lineasActivas.filter((l) => !idsLineas.has(l.id));
      if (aBorrarL.length) await em.remove(aBorrarL);
      const porIdL = new Map(lineasActivas.map((l) => [l.id, l]));
      const lineasGuardar: ReservaLinea[] = [];
      for (const l of lineasIn) {
        const cantidad = Math.floor(Number(l.cantidad));
        const precio = Number(l.precio_unit_usd).toFixed(2);
        const subtotal = (cantidad * Number(precio)).toFixed(2);
        const existente = l.id ? porIdL.get(l.id) : undefined;
        if (existente) {
          existente.concepto = String(l.concepto).trim();
          existente.cantidad = cantidad;
          existente.precio_unit_usd = precio;
          existente.subtotal_usd = subtotal;
          lineasGuardar.push(existente);
        } else {
          lineasGuardar.push(
            em.create(ReservaLinea, {
              reserva_id: id,
              tipo: 'extra',
              concepto: String(l.concepto).trim(),
              cantidad,
              precio_unit_usd: precio,
              subtotal_usd: subtotal,
            }),
          );
        }
      }
      if (lineasGuardar.length) await em.save(lineasGuardar);

      // Ajustes manuales: replace-all igual que las líneas.
      const idsAjustes = new Set(ajustesIn.map((a) => a.id).filter((x): x is string => Boolean(x)));
      const aBorrarA = ajustesActivos.filter((a) => !idsAjustes.has(a.id));
      if (aBorrarA.length) await em.remove(aBorrarA);
      const porIdA = new Map(ajustesActivos.map((a) => [a.id, a]));
      const ajustesGuardar: ReservaAjuste[] = [];
      for (const a of ajustesIn) {
        const datos = {
          tipo: a.tipo,
          monto_usd: Number(a.monto_usd).toFixed(2),
          motivo: String(a.motivo).trim(),
          origen: 'manual' as const,
          creado_por: usuarioId,
        };
        const existente = a.id ? porIdA.get(a.id) : undefined;
        if (existente) {
          Object.assign(existente, datos);
          ajustesGuardar.push(existente);
        } else {
          ajustesGuardar.push(em.create(ReservaAjuste, { reserva_id: id, ...datos }));
        }
      }
      if (ajustesGuardar.length) await em.save(ajustesGuardar);

      // Recalcular con pasajeros/tarifas reales (autoridad del servidor).
      const [pasajeros, tarifas, fecha] = await Promise.all([
        em.find(Pasajero, { where: { reserva_id: id }, order: { orden: 'ASC' } }),
        em.find(Tarifa, { where: { fecha_tour_id: r.fecha_tour_id } }),
        em.findOne(FechaTour, { where: { id: r.fecha_tour_id } }),
      ]);
      const calculo = calcularPrecioAdministrado({
        pasajeros: pasajeros.map((p) => ({ categoria: CATEGORIA_A_FE(p.categoria), ref: p.ref_cliente ?? p.id, etiqueta: p.nombre })),
        tarifas: tarifas.map((t) => ({
          categoria: CATEGORIA_A_FE(t.categoria),
          precio_usd: String(t.precio_usd),
          ...(t.precio_individual_usd ? { precio_individual_usd: String(t.precio_individual_usd) } : {}),
        })),
        unidad_precio: fecha?.unidad_precio ?? 'por_persona',
        lineas: lineasGuardar.map((l) => ({
          concepto: l.concepto,
          cantidad: l.cantidad,
          precio_unit_usd: String(l.precio_unit_usd),
        })),
        ajustes: ajustesGuardar.map((a) => ({
          tipo: a.tipo,
          monto_usd: String(a.monto_usd),
          motivo: a.motivo,
        })),
      });

      const anterior = {
        total_usd: r.total_usd,
        subtotal_usd: r.subtotal_usd,
        adicionales_usd: r.adicionales_usd,
        descuentos_usd: r.descuentos_usd,
      };
      const roles = asignarRolesCobro(
        pasajeros.map((p) => ({ categoria: CATEGORIA_A_FE(p.categoria) })),
        fecha?.unidad_precio ?? 'por_persona',
      );
      const pasajerosCambiados = pasajeros.filter((p, i) => {
        const rol = roles[i];
        const rolNuevo = rol?.rol_cobro ?? null;
        const grupoNuevo = rol?.pareja_grupo ?? null;
        if ((p.rol_cobro ?? null) === rolNuevo && (p.pareja_grupo ?? null) === grupoNuevo) return false;
        p.rol_cobro = rolNuevo;
        p.pareja_grupo = grupoNuevo;
        return true;
      });
      if (pasajerosCambiados.length) await em.save(pasajerosCambiados);
      r.subtotal_usd = calculo.subtotal_usd;
      r.adicionales_usd = calculo.adicionales_usd;
      r.descuentos_usd = calculo.descuento_usd;
      r.total_usd = calculo.total_usd;
      r.desglose = { origen: 'administrado', ...calculo } as Record<string, unknown>;
      r.version += 1;
      r.ultima_actividad_en = new Date();
      await em.save(Reserva, r);
      await em.save(
        AuditLog,
        em.create(AuditLog, {
          ocurrido_en: new Date(),
          actor_tipo: 'usuario',
          usuario_id: usuarioId,
          entidad: 'reserva',
          entidad_id: id,
          accion: 'reserva.precio_editado',
          valor_anterior: anterior,
          valor_nuevo: {
            motivo,
            justificacion: String(body.justificacion ?? '').trim() || null,
            lineas: lineasGuardar.map((l) => ({
              concepto: l.concepto,
              cantidad: l.cantidad,
              precio_unit_usd: String(l.precio_unit_usd),
            })),
            ajustes: ajustesGuardar.map((a) => ({
              tipo: a.tipo,
              monto_usd: String(a.monto_usd),
              motivo: a.motivo,
            })),
            total_usd: calculo.total_usd,
          },
        }),
      );
      return { reserva: r, calculo };
    });

    const neto = num(resultado.reserva.aprobado_usd) - num(resultado.reserva.reembolsado_usd);
    return {
      ok: true,
      total_usd: resultado.reserva.total_usd,
      saldo_usd: Math.max(0, num(resultado.reserva.total_usd) - neto).toFixed(2),
      advertencias: resultado.calculo.advertencias,
      ...(neto > 0
        ? {
            advertencia:
              'La reserva ya tiene pagos aprobados; el nuevo total puede dejar saldo a favor o pendiente.',
          }
        : {}),
    };
  }

  async revelar(id: string, body: { campo: string; pasajero_ref?: string; motivo: string }) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    const campo = body.campo === 'fecha_nacimiento' ? 'fecha_nacimiento' : 'documento';
    const qb = this.pasajeros.createQueryBuilder('p').where('p.reserva_id = :id', { id });
    if (body.pasajero_ref) qb.andWhere('p.ref_cliente = :ref', { ref: body.pasajero_ref });
    else qb.andWhere('p.es_titular = 1');
    const p = await qb.getOne();
    if (!p) throw DomainError.noEncontrado('Pasajero');
    const valor = campo === 'documento' ? descifrarONull(p.documento_enc) : descifrarONull(p.fecha_nacimiento_enc);
    await this.auditoriaRepo.save(
      this.auditoriaRepo.create({
        ocurrido_en: new Date(),
        actor_tipo: 'usuario',
        entidad: 'reserva',
        entidad_id: id,
        accion: 'reserva.dato_revelado',
        valor_anterior: null,
        valor_nuevo: { campo, motivo: body.motivo },
      }),
    );
    return { valor };
  }

  async simularCancelacion(id: string) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    const fecha = await this.fechaRepo.findOne({ where: { id: r.fecha_tour_id } });
    const salida = fecha ? new Date(`${fecha.fecha_salida}T${fecha.hora_salida}:00`) : new Date();
    const dias = Math.max(0, Math.ceil((salida.getTime() - Date.now()) / 86400000));
    const tour = fecha ? await this.tourRepo.findOne({ where: { id: fecha.tour_id } }) : null;
    let politica: PoliticaCancelacion | null = null;
    if (tour?.politica_cancelacion_id) {
      politica = await this.politicas.findOne({ where: { id: tour.politica_cancelacion_id } });
    }
    const tramos = (politica?.tramos ?? []) as { dias_min: number; dias_max: number | null; reembolso_pct: number }[];
    const tramo = tramos.find((t) => dias >= t.dias_min && (t.dias_max === null || dias <= t.dias_max)) ?? tramos[tramos.length - 1];
    const pct = tramo?.reembolso_pct ?? 0;
    const total = num(r.total_usd);
    return {
      dias_para_salida: dias,
      tramo: {
        porcentaje: pct,
        descripcion: tramo
          ? `Reembolso del ${pct} % (${tramo.dias_min}+ días antes)`
          : 'Sin política de cancelación',
      },
      monto_sugerido: ((total * pct) / 100).toFixed(2),
    };
  }

  async cancelarReserva(id: string, body: { origen: string; motivo: string; monto_reembolso?: string; forzar?: boolean }, usuarioId: string) {
    const origen = (['cliente', 'agencia', 'fuerza_mayor'].includes(body.origen) ? body.origen : 'agencia') as
      | 'cliente'
      | 'agencia'
      | 'fuerza_mayor';
    await this.reservasService.cancelar(id, { origen, motivo: body.motivo, forzar: body.forzar }, usuarioId);
    return { ok: true };
  }

  async reprogramar(id: string, body: { fecha_tour_id: string; motivo: string; diferencia_usd?: string }, usuarioId: string) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    const destino = await this.fechaRepo.findOne({ where: { id: body.fecha_tour_id } });
    if (!destino) throw DomainError.noEncontrado('Fecha destino');
    if (destino.estado !== 'publicada') throw DomainError.validacion('La fecha destino no está publicada');
    const disponibilidad = await this.cupos.disponibilidad(destino.id);
    const necesarios = r.cupo_pasajeros || (await this.pasajeros.count({ where: { reserva_id: id } }));
    if (disponibilidad.disponible < necesarios) {
      throw DomainError.validacion('La salida destino no tiene cupos suficientes', [
        { campo: 'fecha_tour_id', codigo: 'SIN_CUPO', mensaje: 'Sin cupo suficiente' },
      ]);
    }
    const anterior = r.fecha_tour_id;
    // Libera cupo anterior y retiene en destino (best-effort, dev).
    if (r.cupo_estado === 'retenido' || r.cupo_estado === 'vendido') {
      await this.cupos.liberar(
        anterior,
        r.id,
        r.cupo_pasajeros,
        r.cupo_opciones,
        'liberacion',
        undefined,
        r.cupo_estado === 'vendido',
      );
    }
    r.fecha_tour_id = destino.id;
    r.cupo_estado = 'retenido';
    r.cupo_pasajeros = necesarios;
    r.version += 1;
    await this.reservaRepo.save(r);
    await this.cupos.retener(destino.id, r.id, necesarios, [], 'hold', undefined).catch(() => undefined);
    await this.auditoriaRepo.save(
      this.auditoriaRepo.create({
        ocurrido_en: new Date(),
        actor_tipo: 'usuario',
        usuario_id: usuarioId,
        entidad: 'reserva',
        entidad_id: id,
        accion: 'reserva.reprogramada',
        valor_anterior: { fecha_tour_id: anterior },
        valor_nuevo: { fecha_tour_id: destino.id, motivo: body.motivo },
      }),
    );
    return { ok: true, diferencia_usd: body.diferencia_usd ?? '0.00' };
  }

  async reactivar(id: string, usuarioId: string) {
    await this.reservasService.reactivar(id, usuarioId);
    return { ok: true };
  }

  /**
   * **Confirma la reserva manualmente** (acción de la agencia).
   *
   * Cuando el titular no reporta el pago desde el formulario —porque la
   * agencia lo cobra por adelantado, por transferencia o en el punto de
   * encuentro— la reserva se queda en `pendiente_pago` y nadie la avanza.
   * Esta acción la confirma: asigna el código `VJ-AAAA-NNNNN`, convierte el
   * hold en venta y encola la generación del voucher.
   *
   * No exige que el saldo esté en cero: la agencia puede confirmar con un
   * abono y cobrar el resto al abordar (así funciona el chat de Escapate
   * Tours). El pago se registra después y nace aprobado.
   */
  async confirmarReserva(id: string, body: { motivo?: string }, usuarioId: string) {
    const r = await this.reservaRepo.findOne({ where: { id } });
    if (!r) throw DomainError.noEncontrado('Reserva');
    if (r.estado !== 'pendiente_pago') {
      throw DomainError.transicionInvalida(
        `No se puede confirmar una reserva en estado ${r.estado}`,
      );
    }

    // Sin firma de términos no se confirma: el voucher la necesita.
    const firma = await this.firmas.findOne({ where: { reserva_id: id, vigente: true } });
    if (!firma) {
      throw DomainError.validacion('La reserva todavía no tiene firma de términos vigente', [
        { campo: 'firma', codigo: 'SIN_FIRMA', mensaje: 'Falta la firma de los términos.' },
      ]);
    }

    // El pago ya no es prerrequisito: la reserva se confirma primero y el pago
    // se registra (o se cobra) después, naciendo aprobado.

    const motivo = String(body.motivo ?? '').trim() || 'Confirmación manual de la agencia';
    const saldoAntes = Math.max(0, num(r.total_usd) - (num(r.aprobado_usd) - num(r.reembolsado_usd)));

    const actualizada = await this.stateMachine.transicionar(
      id,
      'confirmar_pago',
      { tipo: 'usuario', id: usuarioId },
      { motivo },
    );
    await this.vouchersService.procesarPendienteEnSegundoPlano(id);

    await this.auditoriaRepo.save(
      this.auditoriaRepo.create({
        ocurrido_en: new Date(),
        actor_tipo: 'usuario',
        usuario_id: usuarioId,
        entidad: 'reserva',
        entidad_id: id,
        accion: 'reserva.confirmada_manualmente',
        valor_anterior: { estado: r.estado, saldo_usd: saldoAntes.toFixed(2) },
        valor_nuevo: { estado: actualizada.estado, codigo: actualizada.codigo, motivo },
      }),
    );

    const detalle = await this.reservaFe(actualizada);
    return {
      ok: true,
      estado: actualizada.estado,
      codigo: actualizada.codigo ?? '',
      saldo_usd: (detalle.saldo_usd as string) ?? '0.00',
      total_usd: actualizada.total_usd ?? '0.00',
    };
  }

  // =========================================================================
  // Pagos
  // =========================================================================

  async pagos(f: Record<string, string | undefined>) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.listar(f);
    }
    const qb = this.pagoRepo.createQueryBuilder('p').orderBy('p.creado_en', 'ASC');
    if (f.estado) qb.andWhere('p.estado IN (:...est)', { est: f.estado.split(',') });
    if (f.reserva_id) qb.andWhere('p.reserva_id = :rid', { rid: f.reserva_id });
    if (f.busqueda) {
      qb.leftJoin(Reserva, 'r', 'r.id = p.reserva_id')
        .andWhere('(p.referencia LIKE :q OR r.codigo LIKE :q OR r.ref_corta LIKE :q)', { q: `%${f.busqueda}%` });
    }
    const limite = Math.min(Number(f.limite) || 20, 100);
    const cursor = f.cursor ? Number(f.cursor) : 0;
    const [rows, total] = await qb.skip(cursor).take(limite).getManyAndCount();
    const claves = await this.clavesMetodo();
    const reservasRows = rows.length
      ? await this.reservaRepo.find({ where: { id: In(rows.map((p) => p.reserva_id)) } })
      : [];
    const reservaPorId = new Map(reservasRows.map((r) => [r.id, r]));
    const preReservas = await this.precargarReservas(reservasRows);
    const items = await Promise.all(
      rows.map(async (p) => {
        const fe = await this.pagoFe(p, claves);
        const reserva = reservaPorId.get(p.reserva_id);
        fe.reserva = reserva ? await this.reservaFe(reserva, { pre: preReservas }) : null;
        return fe;
      }),
    );
    return { items, next_cursor: cursor + limite < total ? String(cursor + limite) : null, total };
  }

  async pagoDetalle(id: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.detalle(id);
    }
    const p = await this.pagoRepo.findOne({ where: { id } });
    if (!p) throw DomainError.noEncontrado('Pago');
    const fe = await this.pagoFe(p);
    const reserva = await this.reservaRepo.findOne({ where: { id: p.reserva_id } });
    if (!reserva) throw DomainError.noEncontrado('Reserva del pago');
    fe.reserva = await this.reservaFe(reserva);
    return fe;
  }

  /** Comprobante de pago en PDF: lo genera si aún no existe. */
  async reciboPago(id: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.recibo(id);
    }
    const p = await this.pagoRepo.findOne({ where: { id } });
    if (!p) throw DomainError.noEncontrado('Pago');
    return this.comprobanteService.urlRecibo(id);
  }

  /**
   * Acciones correctivas sobre un pago. Ya no existe la aprobación: el pago
   * nace aprobado al registrarse. Sólo queda **anular** (con motivo).
   */
  async validarPago(id: string, body: { accion: string; motivo?: string }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.validar(id, body, usuarioId);
    }
    if (body.accion !== 'anular') {
      throw DomainError.validacion('Los pagos ya no se aprueban ni se rechazan: se registran aprobados. Sólo queda anularlos.');
    }
    await this.pagosService.anular(id, body.motivo ?? 'Anulado por operador', usuarioId);
    const p = await this.pagoRepo.findOne({ where: { id } });
    const reserva = p ? await this.reservaRepo.findOne({ where: { id: p.reserva_id } }) : null;
    return { ok: true, saldo_usd: reserva ? (await this.reservaFe(reserva)).saldo_usd : '0.00' };
  }

  /** Comprobante del abono: nunca debe tumbar el registro del pago. */
  async generarRecibo(pagoId: string): Promise<void> {
    try {
      await this.comprobanteService.generarEnSegundoPlano(pagoId);
    } catch {
      // El pago ya quedó registrado; el recibo se regenera al descargarlo.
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
        HttpStatus.UNPROCESSABLE_ENTITY,
        'RESERVA_LIQUIDADA',
        'La reserva ya está liquidada: no se pueden registrar más pagos.',
      );
    }
    if (montoUsd > saldo + 0.005) {
      throw new DomainError(
        HttpStatus.UNPROCESSABLE_ENTITY,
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

  async registrarPagoEfectivo(id: string, body: { monto: string; referencia?: string; nota?: string }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.registrarEfectivo(id, body, usuarioId);
    }
    const reserva = await this.reservaRepo.findOne({ where: { id } });
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    const efectivo = await this.metodos.findOne({ where: { clave: 'efectivo' } });
    if (!efectivo) throw DomainError.validacion('Método efectivo no configurado');
    const monto = Number(body.monto);
    if (!Number.isFinite(monto) || monto <= 0) throw DomainError.validacion('Monto inválido');
    this.validarPagoContraSaldo(reserva, monto);
    const pago = await this.pagoRepo.save(
      this.pagoRepo.create({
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
      }),
    );
    void pago;
    await this.pagosService.recalcularEstadoPago(id);
    // Si el pago cubre el saldo, la reserva queda confirmada (código +
    // voucher). Antes había que confirmarla a mano.
    const actualizada = await this.reservaRepo.findOne({ where: { id } });
    if (actualizada && actualizada.estado === 'pendiente_pago') {
      const saldo = num(actualizada.total_usd) - (num(actualizada.aprobado_usd) - num(actualizada.reembolsado_usd));
      if (saldo <= 0.005) {
        await this.stateMachine.transicionar(id, 'confirmar_pago', { tipo: 'usuario', id: usuarioId }, {
          motivo: `Pago en efectivo de USD ${monto.toFixed(2)}`,
        });
        await this.vouchersService.procesarPendienteEnSegundoPlano(id);
      }
    }
    // Comprobante del abono (mejor esfuerzo: si falla, se regenera al descargar).
    await this.generarRecibo(pago.id);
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
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.registrarPagoReserva(id, body, usuarioId);
    }
    const reserva = await this.reservaRepo.findOne({ where: { id } });
    if (!reserva) throw DomainError.noEncontrado('Reserva');

    const metodo = await this.metodos.findOne({
      where: { clave: String(body.metodo_clave ?? ''), activo: true },
    });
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
      const vigente = await this.configService.tasaVigente();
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
      const dup = await this.pagoRepo
        .createQueryBuilder('p')
        .innerJoin(MetodoPago, 'm', 'm.id = p.metodo_id')
        .where('m.clave = :clave', { clave: metodo.clave })
        .andWhere('p.referencia_norm = :ref', { ref: referenciaNorm })
        .andWhere('p.reserva_id != :rid', { rid: id })
        .andWhere('p.estado != :anulado', { anulado: 'anulado' })
        .getOne();
      duplicadoDe = dup?.id ?? null;
    }

    const usuario = await this.usuarios.findOne({ where: { id: usuarioId } });
    const pago = await this.pagoRepo.save(
      this.pagoRepo.create({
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
      }),
    );

    await this.pagosService.recalcularEstadoPago(id);

    // Si el pago cubre el saldo, la reserva pendiente se confirma sola
    // (código + voucher). Antes había que confirmarla a mano.
    const actualizada = await this.reservaRepo.findOne({ where: { id } });
    if (actualizada && actualizada.estado === 'pendiente_pago') {
      const saldo = num(actualizada.total_usd) - (num(actualizada.aprobado_usd) - num(actualizada.reembolsado_usd));
      if (saldo <= 0.005) {
        await this.stateMachine.transicionar(id, 'confirmar_pago', { tipo: 'usuario', id: usuarioId }, {
          motivo: `Pago registrado de ${moneda} ${montoNum.toFixed(2)}`,
        });
        await this.vouchersService.procesarPendienteEnSegundoPlano(id);
      }
    }
    // Comprobante del abono (mejor esfuerzo: si falla, se regenera al descargar).
    await this.generarRecibo(pago.id);
    return { ok: true, pago_id: pago.id };
  }

  async reembolsar(id: string, body: { monto: string; metodo: string; motivo: string }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_PAGOS) {
      return this.pagosAdminUC.reembolsar(id, body, usuarioId);
    }
    const p = await this.pagoRepo.findOne({ where: { id } });
    if (!p) throw DomainError.noEncontrado('Pago');
    await this.pagosService.registrarReembolso(
      id,
      {
        monto_usd: Number(body.monto),
        metodo: body.metodo,
        motivo: body.motivo,
        fecha: new Date().toISOString().slice(0, 10),
      },
      usuarioId,
    );
    return { ok: true };
  }

  // =========================================================================
  // Tours, fechas, tarifas, formulario
  // =========================================================================

  async tours(f: Record<string, string | undefined> = {}) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.listar(f);
    }
    const orden: ColumnaOrden[] = [
      { campo: 'creado_en', dir: 'DESC' },
      { campo: 'id', dir: 'DESC' },
    ];
    const qb = this.tourRepo.createQueryBuilder('t');
    if (f.estado) qb.andWhere('t.estado = :estado', { estado: f.estado });
    if (f.tipo) qb.andWhere('t.tipo = :tipo', { tipo: f.tipo });
    if (f.busqueda || f.q) {
      const q = patronBusqueda(f.busqueda ?? f.q ?? '');
      qb.andWhere('(LOWER(t.nombre) LIKE :q OR LOWER(t.clave) LIKE :q)', { q });
    }
    const { limite, cursor } = parsearPaginacion({ limite: f.limite, cursor: f.cursor });
    const total = await qb.getCount();
    aplicarOrdenYCursor(qb, 't', orden, decodificarCursor(cursor));
    const filas = await qb.take(limite + 1).getMany();
    const { datos, siguiente_cursor } = cortarPaginaKeyset(filas, limite, orden);
    const preTours = await this.precargarTours(datos);
    const items = await Promise.all(datos.map((t) => this.tourFe(t, preTours)));
    const stats = await this.statsSalidasPorTour(datos.map((t) => t.id));
    for (const item of items) {
      const s = stats.get(String((item as Record<string, unknown>).id)) ?? {
        salidas_total: 0,
        salidas_futuras: 0,
        proxima_salida: null,
      };
      Object.assign(item, s);
    }
    return { items, next_cursor: siguiente_cursor, total };
  }

  /** Conteo y próxima salida por tour, en una sola query para la página. */
  async statsSalidasPorTour(tourIds: string[]) {
    const vacio = new Map<string, { salidas_total: number; salidas_futuras: number; proxima_salida: string | null }>();
    if (!tourIds.length) return vacio;
    const hoy = new Date().toISOString().slice(0, 10);
    const rows = await this.fechaRepo
      .createQueryBuilder('f')
      .select('f.tour_id', 'tour_id')
      .addSelect('COUNT(*)', 'total')
      .addSelect('SUM(CASE WHEN f.fecha_salida >= :hoy THEN 1 ELSE 0 END)', 'futuras')
      .addSelect('MIN(CASE WHEN f.fecha_salida >= :hoy THEN f.fecha_salida END)', 'proxima')
      .where('f.tour_id IN (:...ids)', { ids: tourIds, hoy })
      .groupBy('f.tour_id')
      .getRawMany<{ tour_id: string; total: string | number; futuras: string | number; proxima: string | null }>();
    return new Map(
      rows.map((r) => [
        r.tour_id,
        { salidas_total: num(r.total), salidas_futuras: num(r.futuras), proxima_salida: r.proxima ?? null },
      ]),
    );
  }

  async tourDetalle(id: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.detalle(id);
    }
    const tour = await this.tourRepo.findOne({ where: { id } });
    if (!tour) throw DomainError.noEncontrado('Tour');
    const fechas = await this.fechaRepo.find({ where: { tour_id: id }, order: { fecha_salida: 'ASC' } });
    const fechasIds = fechas.map((f) => f.id);
    const [fechasFe, preTour, tarifasRows, versiones] = await Promise.all([
      this.fechasConCupos(fechas),
      this.precargarTours([tour]),
      fechasIds.length
        ? this.tarifas.find({ where: { fecha_tour_id: In(fechasIds) } })
        : Promise.resolve([] as Tarifa[]),
      this.formVersions.find({
        where: { tour_id: id },
        order: { version: 'DESC' },
      }),
    ]);
    const tarifas = tarifasRows.map((t) => tarifaPublica(t));
    const version = preTour.versionesForm.get(id);
    const formulario = version ? formularioPublico(version) : null;
    return {
      tour: await this.tourFe(tour, preTour),
      fechas: fechasFe,
      tarifas,
      formulario,
      form_versiones: versiones.map((v) => formularioPublico(v)),
    };
  }

  async guardarTour(id: string | null, body: Record<string, unknown>) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.guardar(id, body);
    }
    const datos: Record<string, unknown> = {
      nombre: body.nombre,
      tipo: body.tipo,
      descripcion: body.descripcion,
      itinerario: body.itinerario,
      cenas: body.cenas !== undefined ? normalizarItinerario(body.cenas) : undefined,
      incluye: body.incluye,
      no_incluye: body.no_incluye,
      imagenes: body.imagenes,
    };
    // Campos del documento de tour (catálogo).
    for (const campo of [
      'clave',
      'familia',
      'duracion_dias',
      'duracion_noches',
      'hora_salida',
      'cupos',
      'reserva_usd',
      'unidad_precio',
      'notas',
    ]) {
      if (body[campo] !== undefined) datos[campo] = body[campo];
    }
    if (body.politica_cancelacion_id !== undefined) datos.politica_cancelacion_id = body.politica_cancelacion_id || null;
    if (body.terminos_version_id !== undefined) {
      // El tour referencia la plantilla; el frontend manda la versión.
      const v = body.terminos_version_id
        ? await this.terminosVersiones.findOne({ where: { id: String(body.terminos_version_id) } })
        : null;
      datos.plantilla_terminos_id = v?.plantilla_id ?? null;
    }

    if (datos.unidad_precio !== undefined && !['por_persona', 'por_pareja'].includes(String(datos.unidad_precio))) {
      throw DomainError.validacion('La unidad de precio debe ser por_persona o por_pareja');
    }

    const tourActual = id ? await this.tourRepo.findOne({ where: { id } }) : null;
    if (id && !tourActual) throw DomainError.noEncontrado('Tour');

    const tipoEfectivo = (datos.tipo as Tour['tipo'] | undefined) ?? tourActual?.tipo ?? 'full_day';
    const cenasEfectivas = (datos.cenas as unknown[] | undefined) ?? tourActual?.cenas ?? [];
    if (cenasEfectivas.length > 0 && tipoEfectivo === 'full_day') {
      if (
        tourActual &&
        tourActual.tipo !== 'full_day' &&
        datos.tipo !== undefined &&
        datos.tipo === 'full_day' &&
        datos.cenas === undefined
      ) {
        throw DomainError.validacion('Quita las cenas antes de cambiar el tipo de tour');
      }
      throw DomainError.validacion('Las cenas sólo aplican a fines de semana y multi día');
    }

    if (id) {
      const tour = tourActual!;
      Object.assign(tour, Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined)));
      tour.version += 1;
      await this.tourRepo.save(tour);
      // Los puntos de abordaje se administran en el catálogo global
      // (`/config/puntos-salida`): `body.puntos_abordaje` se ignora aquí.
      return this.tourFe(tour);
    }
    const tour = await this.tourRepo.save(
      this.tourRepo.create({
        ...Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined)),
        estado: 'borrador',
        tipo: (datos.tipo as Tour['tipo']) ?? 'full_day',
        nombre: String(datos.nombre ?? 'Nuevo tour'),
        itinerario: (datos.itinerario as unknown[]) ?? [],
        cenas: (datos.cenas as unknown[]) ?? [],
        incluye: (datos.incluye as string[]) ?? [],
        no_incluye: (datos.no_incluye as string[]) ?? [],
        imagenes: (datos.imagenes as string[]) ?? [],
        notas: (datos.notas as string[]) ?? [],
      } as Tour),
    );
    return this.tourFe(tour);
  }

  /**
   * Clona el tour completo (puntos, precios, formulario) vía el documento
   * del catálogo. `body` lleva overrides del documento (nombre, precios,
   * fechas…) y `activar` para activarlo si cumple los requisitos.
   */
  async duplicarTour(id: string, body: Record<string, unknown>, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.duplicar(id, body, usuarioId);
    }
    const { activar, ...overrides } = body ?? {};
    const { tour } = await this.catalogoService.duplicar(
      id,
      overrides as OverridesClonarTour,
      { usuarioId },
    );
    await this.auditoriaRepo.save(
      this.auditoriaRepo.create({
        ocurrido_en: new Date(),
        actor_tipo: 'usuario',
        usuario_id: usuarioId,
        entidad: 'tour',
        entidad_id: tour.id,
        accion: 'tour.duplicado',
        valor_anterior: null,
        valor_nuevo: { origen_id: id, overrides },
      }),
    );
    if (activar === true) {
      await this.toursService.cambiarEstado(tour.id, 'activo', usuarioId);
      const activado = await this.tourRepo.findOneOrFail({ where: { id: tour.id } });
      return this.tourFe(activado);
    }
    return this.tourFe(tour);
  }

  // ── documento de tour (el catálogo como contrato) ──────────────────────

  /** Documento del tour con la forma del catálogo. */
  async documentoTour(id: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.documento(id);
    }
    return this.catalogoService.documento(id);
  }

  /** Crea o actualiza un tour a partir de su documento. */
  async guardarDocumento(id: string | null, body: Record<string, unknown>, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.guardarDocumento(id, body, usuarioId);
    }
    const resultado = await this.catalogoService.guardarDocumento(id, body as never, { usuarioId });
    return { tour: await this.tourFe(resultado.tour), documento: resultado.documento };
  }

  /** Crea varias salidas con sus tarifas (fechas explícitas o recurrentes). */
  async fechasMasivo(tourId: string, body: Record<string, unknown>) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.masivo(tourId, body);
    }
    const resultado = await this.catalogoService.fechasMasivo(tourId, body as never);
    const fechas = await this.fechasConCupos(resultado.fechas);
    return {
      fechas,
      creadas: resultado.creadas,
      actualizadas: resultado.actualizadas,
      tarifas_creadas: resultado.tarifas_creadas,
    };
  }

  /** Publica el formulario base del tour (punto de salida, almuerzo, alergias). */
  async formularioPlantilla(tourId: string, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.formularioPlantilla(tourId, usuarioId);
    }
    return this.catalogoService.formularioPlantilla(tourId, usuarioId);
  }

  /** Publica la versión del formulario: crea la n+1 y archiva la anterior. */
  async publicarFormulario(tourId: string, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.publicarFormulario(tourId, usuarioId);
    }
    const resultado = await this.toursService.publicarFormulario(tourId, usuarioId);
    this.cacheEstatico.limpiar('form:versiones');
    return {
      version: resultado.version.version,
      estado: resultado.version.estado,
      impacto: resultado.impacto,
    };
  }

  /** Requisitos de activación: los calcula el servidor. */
  async requisitosTour(id: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.requisitos(id);
    }
    const requisitos = await this.toursService.requisitos(id);
    return { ok: requisitos.every((r) => r.ok), requisitos };
  }

  /** Horarios de recogida de los puntos de este tour. */
  async guardarPuntos(tourId: string, body: { puntos: { clave: string; hora: string; confirmar_hora?: boolean }[] }) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.guardarPuntos(tourId, body);
    }
    await this.catalogoService.guardarPuntos(tourId, body.puntos ?? []);
    const tour = await this.tourRepo.findOne({ where: { id: tourId } });
    if (!tour) throw DomainError.noEncontrado('Tour');
    return this.tourFe(tour);
  }

  /** Exporta todo el catálogo con la forma del JSON de referencia. */
  async exportarCatalogo() {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.exportarCatalogo();
    }
    return this.catalogoService.exportarCatalogo();
  }

  async cambiarEstadoTour(id: string, estado: 'activo' | 'archivado', usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.cambiarEstado(id, estado, usuarioId);
    }
    try {
      await this.toursService.cambiarEstado(id, estado === 'activo' ? 'activo' : 'archivado', usuarioId);
      return { ok: true, bloqueos: [] as string[] };
    } catch (e) {
      const err = e as { response?: { detalles?: { mensaje?: string }[] }; message?: string };
      const bloqueos = (err.response?.detalles ?? []).map((d) => d.mensaje ?? '').filter(Boolean);
      if (bloqueos.length) return { ok: false, bloqueos };
      throw e;
    }
  }

  async fechas(tourId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.listar(tourId);
    }
    const fechas = await this.fechaRepo.find({ where: { tour_id: tourId }, order: { fecha_salida: 'ASC' } });
    return this.fechasConCupos(fechas);
  }

  async fechasTodas() {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.listarTodas();
    }
    const fechas = await this.fechaRepo.find({ order: { fecha_salida: 'ASC' } });
    return this.fechasConCupos(fechas);
  }

  async guardarFecha(body: Record<string, unknown>, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.guardar(body, usuarioId);
    }
    const tourId = String(body.tour_id ?? '');
    const id = body.id ? String(body.id) : null;
    const estadoDeseado = (body.estado ? String(body.estado) : null) as EstadoFecha | null;
    let unidadDeseada: FechaTour['unidad_precio'] | null = null;
    if (body.unidad_precio !== undefined && body.unidad_precio !== null) {
      const valor = String(body.unidad_precio);
      if (!['por_persona', 'por_pareja'].includes(valor)) {
        throw DomainError.validacion('La unidad de precio debe ser por_persona o por_pareja');
      }
      unidadDeseada = valor as FechaTour['unidad_precio'];
    }

    let fecha: FechaTour;
    if (id) {
      const actual = await this.fechaRepo.findOne({ where: { id } });
      if (!actual) throw DomainError.noEncontrado('Fecha');
      if (body.fecha_salida !== undefined) actual.fecha_salida = String(body.fecha_salida);
      if (body.hora_salida !== undefined) actual.hora_salida = String(body.hora_salida);
      if (body.cupos_total !== undefined) {
        const cupos = Number(body.cupos_total);
        const ocupado = actual.cupos_retenidos + actual.cupos_vendidos;
        if (cupos < ocupado) {
          throw DomainError.validacion('cupos_total no puede ser menor que lo ocupado', [
            { campo: 'cupos_total', codigo: 'CUPO_MENOR_A_OCUPADO', mensaje: `Mínimo ${ocupado}` },
          ]);
        }
        actual.cupos_total = cupos;
      }
      if (body.corte_venta_horas !== undefined) actual.corte_venta_horas = Number(body.corte_venta_horas);
      if (unidadDeseada) actual.unidad_precio = unidadDeseada;
      actual.version += 1;
      fecha = await this.fechaRepo.save(actual);
    } else {
      const tour = await this.tourRepo.findOne({ where: { id: tourId } });
      if (!tour) throw DomainError.noEncontrado('Tour');
      const fechaSalida = String(body.fecha_salida ?? '');
      const duplicada = await this.fechaRepo.findOne({ where: { tour_id: tourId, fecha_salida: fechaSalida } });
      if (duplicada) {
        throw DomainError.validacion('Ya existe una salida para esa fecha', [
          { campo: 'fecha_salida', codigo: 'FECHA_DUPLICADA', mensaje: 'Edita la salida existente' },
        ]);
      }
      fecha = await this.fechaRepo.save(
        this.fechaRepo.create({
          tour_id: tourId,
          fecha_salida: fechaSalida,
          hora_salida: String(body.hora_salida ?? '08:00'),
          cupos_total: Number(body.cupos_total ?? 20),
          corte_venta_horas: Number(body.corte_venta_horas ?? 12),
          unidad_precio: unidadDeseada ?? tour.unidad_precio,
          estado: 'borrador',
        }),
      );
    }

    // Sin tarifas la salida no puede publicarse: se copia la matriz del tour.
    const nTarifas = await this.tarifas.count({ where: { fecha_tour_id: fecha.id } });
    if (nTarifas === 0) await this.copiarMatrizTarifas(fecha.tour_id, fecha.id);

    if (estadoDeseado && estadoDeseado !== fecha.estado) {
      const accion = this.accionEstadoFecha(fecha.estado, estadoDeseado);
      await this.fechasService.cambiarEstado(fecha.id, accion, usuarioId, typeof body.motivo === 'string' ? body.motivo : undefined);
      fecha = await this.fechaRepo.findOneOrFail({ where: { id: fecha.id } });
    }
    return this.fechaFe(fecha);
  }

  async publicarFecha(id: string, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.publicar(id, usuarioId);
    }
    const fecha = await this.fechaRepo.findOne({ where: { id } });
    if (!fecha) throw DomainError.noEncontrado('Fecha');
    const nTarifas = await this.tarifas.count({ where: { fecha_tour_id: id } });
    if (nTarifas === 0) await this.copiarMatrizTarifas(fecha.tour_id, id);
    await this.fechasService.cambiarEstado(id, 'publicar', usuarioId);
    return { ok: true };
  }

  /** Transiciones alcanzables desde el guardado de salida (cancelar va por su flujo con confirmación). */
  accionEstadoFecha(actual: EstadoFecha, deseada: EstadoFecha): 'publicar' | 'cerrar' | 'reabrir' {
    const accion = (
      {
        borrador: { publicada: 'publicar' },
        publicada: { cerrada: 'cerrar' },
        cerrada: { publicada: 'reabrir' },
      } as Partial<Record<EstadoFecha, Partial<Record<EstadoFecha, 'publicar' | 'cerrar' | 'reabrir'>>>>
    )[actual]?.[deseada];
    if (!accion) {
      throw DomainError.transicionInvalida(`No se puede pasar una salida de ${actual} a ${deseada}`);
    }
    return accion;
  }

  /** Copia la matriz de precios del tour (`tour_precio`) como tarifas de la salida. */
  async copiarMatrizTarifas(tourId: string, fechaId: string) {
    const precios = await this.fechaRepo.manager.getRepository(TourPrecio).find({ where: { tour_id: tourId } });
    const matriz = new Map(precios.map((p) => [p.categoria, Number(p.precio_usd)]));
    const individuales = new Map(precios.map((p) => [p.categoria, p.precio_individual_usd ?? null]));
    const filas = CATEGORIAS.filter((c) => Number.isFinite(matriz.get(c))).map((categoria) =>
      this.tarifas.create({
        fecha_tour_id: fechaId,
        categoria,
        edad_min: RANGOS_EDAD[categoria].min,
        edad_max: RANGOS_EDAD[categoria].max,
        precio_usd: categoria === 'infante' ? '0.00' : Number(matriz.get(categoria)).toFixed(2),
        precio_individual_usd: individuales.get(categoria) ?? null,
      }),
    );
    if (filas.length) await this.tarifas.save(filas);
  }

  async cerrarFecha(id: string, body: { expirar_pendientes: boolean; motivo?: string }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.cerrar(id, body, usuarioId);
    }
    await this.fechasService.cambiarEstado(id, 'cerrar', usuarioId, body.motivo);
    return { ok: true };
  }

  async cancelarFecha(id: string, body: { motivo: string; confirmacion: string }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.cancelar(id, body, usuarioId);
    }
    if (body.confirmacion !== 'CANCELAR') {
      throw DomainError.validacion('La confirmación no coincide', [{ campo: 'confirmacion', codigo: 'CONFIRMACION', mensaje: 'Escribe CANCELAR para confirmar' }]);
    }
    await this.fechasService.cambiarEstado(id, 'cancelar', usuarioId, body.motivo);
    return { tarea_id: `cancelacion_${id}_${Date.now()}` };
  }

  progresoCancelacion(_tareaId: string) {
    return { estado: 'completado', porcentaje: 100 };
  }

  async autorizarSobrecupo(id: string, body: { cupos_extra: number; motivo: string; codigo_totp?: string }, usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.sobrecupo(id, body, usuarioId);
    }
    await this.fechasService.sobrecupo(id, { cantidad: body.cupos_extra, motivo: body.motivo }, usuarioId);
    return { ok: true };
  }

  async guardarTarifa(body: Record<string, unknown>) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.guardarTarifa(body);
    }
    const id = body.id ? String(body.id) : null;
    const individual = body.precio_individual_usd;
    const datos = {
      fecha_tour_id: String(body.fecha_tour_id ?? ''),
      categoria: CATEGORIA_A_BE(String(body.categoria ?? 'Adulto')),
      edad_min: Number(body.edad_min ?? 0),
      edad_max: Number(body.edad_max ?? 120),
      precio_usd: Number(body.precio_usd ?? 0).toFixed(2),
      precio_individual_usd:
        individual === undefined || individual === null || !Number.isFinite(Number(individual))
          ? null
          : Number(individual).toFixed(2),
    };
    if (id) {
      const t = await this.tarifas.findOne({ where: { id } });
      if (!t) throw DomainError.noEncontrado('Tarifa');
      Object.assign(t, datos);
      await this.tarifas.save(t);
      return tarifaPublica(t);
    }
    const t = await this.tarifas.save(this.tarifas.create(datos));
    return tarifaPublica(t);
  }

  async eliminarTarifa(id: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudFechasUC.eliminarTarifa(id);
    }
    await this.tarifas.delete({ id });
    return { ok: true };
  }

  async formulario(tourId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.formulario(tourId);
    }
    const fv = await this.ultimasVersionesForm();
    const version = fv.get(tourId);
    // Todas las versiones del tour (para el constructor: historial y comparación).
    const versiones = await this.formVersions.find({
      where: { tour_id: tourId },
      order: { version: 'DESC' },
    });
    return {
      formulario: version ? formularioPublico(version) : null,
      versiones: versiones.map((v) => ({
        id: v.id,
        tour_id: v.tour_id,
        version: v.version,
        estado: v.estado,
        definicion: { campos: ((v.definicion ?? {}) as { campos?: unknown[] }).campos ?? [] },
        publicada_en: iso(v.publicada_en) ?? null,
        autor: v.publicada_por ?? null,
        hash: v.hash,
      })),
    };
  }

  async guardarFormulario(tourId: string, body: { definicion: { campos: Record<string, unknown>[] } }, _usuarioId: string) {
    if (this.config.get('caFlags', { infer: true })?.UC_ADMIN_CATALOGO) {
      return this.crudToursUC.guardarFormulario(tourId, body);
    }
    const campos = body.definicion?.campos ?? [];
    // Validación básica de estructura (la validación de dominio completa corre en el flujo público).
    const ids = new Set<string>();
    const errores: { campo: string; mensaje: string; nivel: 'bloqueante' | 'advertencia' }[] = [];
    for (const c of campos) {
      const id = String(c.id ?? '');
      if (!id) errores.push({ campo: 'campos', mensaje: 'Hay un campo sin id', nivel: 'bloqueante' });
      if (ids.has(id)) errores.push({ campo: id, mensaje: `id duplicado: ${id}`, nivel: 'bloqueante' });
      ids.add(id);
      if (!c.label) errores.push({ campo: id, mensaje: 'Falta la etiqueta', nivel: 'advertencia' });
    }
    if (errores.some((e) => e.nivel === 'bloqueante')) return { errores };
    // Nueva versión borrador (o actualiza la borrador existente).
    const existente = await this.formVersions.findOne({
      where: { tour_id: tourId, estado: 'borrador' },
      order: { version: 'DESC' },
    });
    const maxVersion = await this.formVersions
      .createQueryBuilder('v')
      .where('v.tour_id = :t', { t: tourId })
      .getMany()
      .then((vs) => Math.max(0, ...vs.map((v) => v.version)));
    const definicion = { campos };
    const hash = createHash('sha256').update(JSON.stringify(definicion)).digest('hex');
    if (existente) {
      existente.definicion = definicion;
      existente.hash = hash;
      existente.actualizado_en = new Date();
      await this.formVersions.save(existente);
    } else {
      await this.formVersions.save(
        this.formVersions.create({
          tour_id: tourId,
          version: maxVersion + 1,
          estado: 'borrador',
          definicion,
          hash,
        }),
      );
    }
    this.cacheEstatico.limpiar('form:versiones');
    return { errores: errores.filter((e) => e.nivel === 'advertencia') };
  }

  // =========================================================================
  // Salidas
  // =========================================================================

  async salidas(f: Record<string, string | undefined> = {}) {
    const dir = f.orden === 'desc' ? 'DESC' : 'ASC';
    const orden: ColumnaOrden[] = [
      { campo: 'fecha_salida', dir },
      { campo: 'id', dir },
    ];
    const qb = this.fechaRepo.createQueryBuilder('f');
    if (f.tour_id) qb.andWhere('f.tour_id = :t', { t: f.tour_id });
    if (f.mes) qb.andWhere("substr(f.fecha_salida, 1, 7) = :m", { m: f.mes });
    if (f.estado) qb.andWhere('f.estado IN (:...est)', { est: f.estado.split(',') });
    if (f.desde) qb.andWhere('f.fecha_salida >= :desde', { desde: f.desde });
    if (f.hasta) qb.andWhere('f.fecha_salida <= :hasta', { hasta: f.hasta });
    if (f.busqueda || f.q) {
      const q = patronBusqueda(f.busqueda ?? f.q ?? '');
      qb.andWhere(
        '(EXISTS (SELECT 1 FROM tour tq WHERE tq.id = f.tour_id AND LOWER(tq.nombre) LIKE :q) OR f.fecha_salida LIKE :q)',
        { q },
      );
    }
    const { limite, cursor } = parsearPaginacion({ limite: f.limite, cursor: f.cursor });
    const total = await qb.getCount();
    aplicarOrdenYCursor(qb, 'f', orden, decodificarCursor(cursor));
    const filas = await qb.take(limite + 1).getMany();
    const { datos, siguiente_cursor } = cortarPaginaKeyset(filas, limite, orden);
    const tourIds = [...new Set(datos.map((f) => f.tour_id))];
    const toursRows = tourIds.length ? await this.tourRepo.find({ where: { id: In(tourIds) } }) : [];
    const nombrePorTour = new Map(toursRows.map((t) => [t.id, t.nombre]));
    const items = datos.map((f) => {
      const cupos = f.cupos_total + (f.sobrecupo_autorizado ?? 0);
      const disponible = cupos - f.cupos_vendidos - f.cupos_retenidos;
      const alertas: string[] = [];
      if (f.estado === 'publicada' && disponible <= 0) alertas.push('Sin cupo disponible');
      if (f.estado === 'publicada' && disponible <= 3 && disponible > 0) alertas.push(`Solo ${disponible} cupos`);
      if (f.estado === 'cerrada') alertas.push('Salida cerrada');
      if (f.estado === 'cancelada') alertas.push('Salida cancelada');
      return {
        fecha_tour_id: f.id,
        tour: nombrePorTour.get(f.tour_id) ?? '',
        tour_id: f.tour_id,
        fecha: f.fecha_salida,
        hora: f.hora_salida,
        estado: f.estado,
        vendidos: f.cupos_vendidos,
        retenidos: f.cupos_retenidos,
        total: cupos,
        alertas,
      };
    });
    return { items, next_cursor: siguiente_cursor, total };
  }

  async salida(id: string) {
    const fecha = await this.fechaRepo.findOne({ where: { id } });
    if (!fecha) throw DomainError.noEncontrado('Salida');
    const tour = await this.tourRepo.findOne({ where: { id: fecha.tour_id } });
    if (!tour) throw DomainError.noEncontrado('Tour');
    const [tarifasRows, reservasRows, cuposRows] = await Promise.all([
      this.tarifas.find({ where: { fecha_tour_id: id } }),
      this.reservaRepo.find({ where: { fecha_tour_id: id } }),
      this.cuposOpcion.find({ where: { fecha_tour_id: id } }),
    ]);
    const porEstado = new Map<string, number>();
    for (const r of reservasRows) porEstado.set(r.estado, (porEstado.get(r.estado) ?? 0) + 1);
    const manifestReservas = reservasRows.filter((r) => !['cancelada', 'expirada'].includes(r.estado));
    const preReservas = await this.precargarReservas(manifestReservas);
    const manifest = await Promise.all(
      manifestReservas.map((r) => this.reservaFe(r, { pre: preReservas })),
    );
    return {
      fecha: await this.fechaFe(fecha),
      tour: await this.tourFe(tour),
      tarifas: tarifasRows.map((t) => tarifaPublica(t)),
      reservas_por_estado: [...porEstado.entries()].map(([estado, total]) => ({ estado, total })),
      opciones: cuposRows.map((c) => ({
        opcion: c.valor,
        campo_id: c.campo_id,
        cantidad: c.cupo,
        agotados: c.vendidos + c.retenidos,
        cupo: c.cupo,
      })),
      manifest,
    };
  }

  // =========================================================================
  // Clientes
  // =========================================================================

  /**
   * Upsert idempotente de la tabla `cliente` desde los pasajeros con
   * `documento_idx` (backfill para reservas anteriores al alta del flujo).
   */
  private async backfillClientes(): Promise<void> {
    const docs = await this.pasajeros
      .createQueryBuilder('p')
      .select('DISTINCT p.documento_idx', 'doc_idx')
      .where('p.documento_idx IS NOT NULL')
      .getRawMany<{ doc_idx: string }>();
    if (!docs.length) return;
    const idxs = docs.map((d) => d.doc_idx);
    const existentes = await this.clienteRepo.find({ where: { doc_idx: In(idxs) } });
    const tiene = new Set(existentes.map((c) => c.doc_idx));
    const faltantes = idxs.filter((i) => !tiene.has(i));
    if (!faltantes.length) return;
    const muestra = await this.pasajeros.find({ where: { documento_idx: In(faltantes) } });
    const porIdx = new Map<string, Pasajero>();
    for (const p of muestra) {
      if (p.documento_idx && !porIdx.has(p.documento_idx)) porIdx.set(p.documento_idx, p);
    }
    const nuevas = faltantes.map((idx) => {
      const p = porIdx.get(idx);
      const tokens = (p?.nombre ?? 'Cliente').trim().split(/\s+/).filter(Boolean);
      return this.clienteRepo.create({
        doc_idx: idx,
        nombre_ultimo: tokens[tokens.length - 1] ?? 'Cliente',
      });
    });
    await this.clienteRepo.save(nuevas);
  }

  /** Resuelve un cliente por `cliente.id`, `doc_idx` o id de pasajero legado. */
  private async resolverCliente(id: string): Promise<{ cliente: Cliente | null; docIdx: string | null; pasajeros: Pasajero[] }> {
    // Las columnas `id` son UUID: un id legado numérico (p. ej. "24276867")
    // hace que Postgres lance `invalid input syntax for type uuid` antes de
    // llegar a los criterios `doc_idx`/pasajero. Sólo se consultan cuando el
    // valor tiene formato UUID.
    const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    let cliente: Cliente | null = null;
    if (esUuid) cliente = await this.clienteRepo.findOne({ where: { id } });
    if (!cliente) cliente = await this.clienteRepo.findOne({ where: { doc_idx: id } });
    let docIdx = cliente?.doc_idx ?? null;
    if (!docIdx && !esUuid) {
      // La ficha de reserva envía el documento en claro del titular: se
      // resuelve calculando el índice ciego para cada tipo de documento.
      const indices = TIPOS_DOCUMENTO.map((tipo) => indiceDocumento(tipo, id));
      const p = await this.pasajeros.findOne({ where: { documento_idx: In(indices) } });
      docIdx = p?.documento_idx ?? null;
    }
    if (!docIdx && esUuid) {
      const p = await this.pasajeros.findOne({ where: { id } });
      docIdx = p?.documento_idx ?? null;
    }
    if (!docIdx) return { cliente: null, docIdx: null, pasajeros: [] };
    const pasajeros = await this.pasajeros.find({ where: { documento_idx: docIdx } });
    return { cliente, docIdx, pasajeros };
  }

  async clientes(f: Record<string, string | undefined> = {}) {
    await this.backfillClientes();
    const orden: ColumnaOrden[] = [
      { campo: 'creado_en', dir: 'DESC' },
      { campo: 'id', dir: 'DESC' },
    ];
    const qb = this.clienteRepo.createQueryBuilder('c');
    // Sólo clientes con al menos un pasajero: si el filtro fuera post-fetch
    // las páginas del cursor quedarían huecas.
    qb.andWhere('EXISTS (SELECT 1 FROM pasajero px WHERE px.documento_idx = c.doc_idx)');
    const term = (f.busqueda ?? f.q ?? '').trim();
    if (term) {
      const q = patronBusqueda(term);
      const indices = TIPOS_DOCUMENTO.map((tipo) => indiceDocumento(tipo, term));
      qb.andWhere(
        `(EXISTS (SELECT 1 FROM pasajero pb WHERE pb.documento_idx = c.doc_idx
                  AND (LOWER(pb.nombre) LIKE :q OR LOWER(pb.correo) LIKE :q OR LOWER(pb.telefono) LIKE :q OR pb.documento_ultimos4 LIKE :q))
          OR c.doc_idx IN (:...docidxs))`,
        { q, docidxs: indices },
      );
    }
    const { limite, cursor } = parsearPaginacion({ limite: f.limite, cursor: f.cursor });
    const total = await qb.getCount();
    aplicarOrdenYCursor(qb, 'c', orden, decodificarCursor(cursor));
    const filas = await qb.take(limite + 1).getMany();
    const { datos, siguiente_cursor } = cortarPaginaKeyset(filas, limite, orden);
    if (!datos.length) return { items: [], next_cursor: siguiente_cursor, total };

    // Ensamblado sólo de la página: pasajeros, reservas y salidas en batch.
    const docIdxs = datos.map((c) => c.doc_idx);
    const pasajeros = await this.pasajeros.find({ where: { documento_idx: In(docIdxs) } });
    const porDoc = new Map<string, Pasajero[]>();
    for (const p of pasajeros) {
      if (!p.documento_idx) continue;
      porDoc.set(p.documento_idx, [...(porDoc.get(p.documento_idx) ?? []), p]);
    }
    const reservaIds = [...new Set(pasajeros.map((p) => p.reserva_id))];
    const reservasRows = reservaIds.length
      ? await this.reservaRepo.find({ where: { id: In(reservaIds) }, select: ['id', 'fecha_tour_id'] })
      : [];
    const fechaIds = [...new Set(reservasRows.map((r) => r.fecha_tour_id))];
    const fechasRows = fechaIds.length
      ? await this.fechaRepo.find({ where: { id: In(fechaIds) }, select: ['id', 'fecha_salida'] })
      : [];
    const salidaPorReserva = new Map<string, string>();
    const fechaPorId = new Map(fechasRows.map((f) => [f.id, f.fecha_salida]));
    for (const r of reservasRows) {
      const salida = fechaPorId.get(r.fecha_tour_id);
      if (salida) salidaPorReserva.set(r.id, salida);
    }

    const items: Record<string, unknown>[] = [];
    for (const c of datos) {
      const lista = (porDoc.get(c.doc_idx) ?? []).sort(
        (a, b) => Number(b.es_titular) - Number(a.es_titular) || a.id.localeCompare(b.id),
      );
      const principal = lista[0];
      if (!principal) continue;
      const reservaIdsCliente = [...new Set(lista.map((p) => p.reserva_id))];
      const salidas = reservaIdsCliente.map((rid) => salidaPorReserva.get(rid)).filter(Boolean) as string[];
      items.push({
        id: c.id,
        nombre: principal.nombre,
        documento_enmascarado: principal.documento_ultimos4 ? `***${principal.documento_ultimos4}` : '',
        telefono: principal.telefono ?? '',
        correo: principal.correo ?? '',
        reservas: reservaIdsCliente.length,
        ultima_reserva: salidas.length ? salidas.sort().at(-1) : null,
        notas: c.notas ?? '',
      });
    }
    return { items, next_cursor: siguiente_cursor, total };
  }

  async cliente(id: string) {
    const { cliente, docIdx, pasajeros } = await this.resolverCliente(id);
    if (!docIdx || !pasajeros.length) throw DomainError.noEncontrado('Cliente');
    const principal =
      pasajeros.find((p) => p.es_titular) ??
      [...pasajeros].sort((a, b) => String(b.creado_en).localeCompare(String(a.creado_en)))[0];
    const reservaIds = [...new Set(pasajeros.map((p) => p.reserva_id))];
    const reservasRows = await this.reservaRepo.find({
      where: { id: In(reservaIds) },
      order: { creado_en: 'DESC' },
    });
    const preReservas = await this.precargarReservas(reservasRows);
    const reservas = await Promise.all(reservasRows.map((r) => this.reservaFe(r, { pre: preReservas })));

    // Estadísticas de viaje: destinos, fechas y estados.
    const toursMap = new Map<string, { tour_id: string; tour: string; veces: number }>();
    let confirmadas = 0;
    let canceladas = 0;
    let primera: string | null = null;
    let ultima: string | null = null;
    for (const r of reservas) {
      const tourId = String(r['tour_id'] ?? '');
      const tourNom = String(r['tour_nombre'] ?? '');
      const clave = tourId || tourNom;
      if (clave) {
        const t = toursMap.get(clave) ?? { tour_id: tourId, tour: tourNom, veces: 0 };
        t.veces += 1;
        toursMap.set(clave, t);
      }
      const est = String(r['estado'] ?? '');
      if (est === 'confirmada' || est === 'completada') confirmadas += 1;
      if (est === 'cancelada' || est === 'expirada') canceladas += 1;
      const f = r['fecha_salida'] ? String(r['fecha_salida']) : null;
      if (f) {
        if (!primera || f < primera) primera = f;
        if (!ultima || f > ultima) ultima = f;
      }
    }

    return {
      id: cliente?.id ?? docIdx,
      nombre: principal.nombre,
      tipo_doc: (principal.tipo_doc ?? 'otro').toUpperCase(),
      documento_enmascarado: principal.documento_ultimos4 ? `***${principal.documento_ultimos4}` : '',
      telefono: principal.telefono ?? '',
      correo: principal.correo ?? '',
      notas: cliente?.notas ?? '',
      reservas,
      viajes: {
        total: reservas.length,
        confirmadas,
        canceladas,
        tours: [...toursMap.values()].sort((a, b) => b.veces - a.veces),
        primera_fecha: primera,
        ultima_fecha: ultima,
      },
    };
  }

  async guardarNotaCliente(id: string, body: { notas: string }, usuarioId: string) {
    const { cliente, docIdx } = await this.resolverCliente(id);
    let destino = cliente;
    if (!destino) {
      // Cliente legado sin fila en `cliente`: se crea para persistir la nota.
      if (!docIdx) throw DomainError.noEncontrado('Cliente');
      destino = this.clienteRepo.create({ doc_idx: docIdx, nombre_ultimo: 'Cliente' });
    }
    destino.notas = body.notas;
    await this.clienteRepo.save(destino);
    await this.auditoriaRepo.save(
      this.auditoriaRepo.create({
        ocurrido_en: new Date(),
        actor_tipo: 'usuario',
        usuario_id: usuarioId,
        entidad: 'cliente',
        entidad_id: destino.id ?? null,
        accion: 'cliente.nota_editada',
        valor_anterior: null,
        valor_nuevo: { notas: body.notas },
      }),
    );
    return { ok: true };
  }

  // =========================================================================
  // Reportes
  // =========================================================================

  async reportes(params: { desde: string; hasta: string }) {
    const desde = params.desde || '1970-01-01';
    const hasta = params.hasta || '2999-12-31';
    const pagosAprobados = await this.pagoRepo
      .createQueryBuilder('p')
      .where('p.estado = :e', { e: 'aprobado' })
      .andWhere('p.fecha_pago >= :d', { d: desde })
      .andWhere('p.fecha_pago <= :h', { h: hasta })
      .getMany();

    const porTour = new Map<string, { tour: string; total_usd: string; reservas: Set<string> }>();
    const porMetodo = new Map<string, { metodo: string; total_usd: number; pagos: number }>();
    const claves = await this.clavesMetodo();
    for (const p of pagosAprobados) {
      const reserva = await this.reservaRepo.findOne({ where: { id: p.reserva_id } });
      const fecha = reserva ? await this.fechaRepo.findOne({ where: { id: reserva.fecha_tour_id } }) : null;
      const tour = fecha ? await this.tourRepo.findOne({ where: { id: fecha.tour_id } }) : null;
      const nombreTour = tour?.nombre ?? 'Sin tour';
      const acc = porTour.get(nombreTour) ?? { tour: nombreTour, total_usd: '0.00', reservas: new Set<string>() };
      acc.total_usd = (num(acc.total_usd) + num(p.monto_usd_equivalente)).toFixed(2);
      acc.reservas.add(p.reserva_id);
      porTour.set(nombreTour, acc);
      const clave = claves.get(p.metodo_id) ?? 'otro';
      const mm = porMetodo.get(clave) ?? { metodo: clave, total_usd: 0, pagos: 0 };
      mm.total_usd += num(p.monto_usd_equivalente);
      mm.pagos += 1;
      porMetodo.set(clave, mm);
    }

    const pendientes = await this.pagoRepo.find({ where: { estado: In(['reportado', 'correccion_solicitada']) } });
    const reembolsosRows = await this.reembolsos.find();
    const reembolsosFiltrados = reembolsosRows.filter((r) => r.fecha >= desde && r.fecha <= hasta);

    const fechasRango = await this.fechaRepo
      .createQueryBuilder('f')
      .where('f.fecha_salida >= :d', { d: desde })
      .andWhere('f.fecha_salida <= :h', { h: hasta })
      .getMany();
    const ocupacion: Record<string, unknown>[] = [];
    for (const f of fechasRango) {
      const tour = await this.tourRepo.findOne({ where: { id: f.tour_id } });
      const total = f.cupos_total + (f.sobrecupo_autorizado ?? 0);
      ocupacion.push({
        fecha: f.fecha_salida,
        tour: tour?.nombre ?? '',
        vendidos: f.cupos_vendidos,
        total,
        pct: total > 0 ? Math.round((f.cupos_vendidos / total) * 100) : 0,
      });
    }

    return {
      ventas_por_tour: [...porTour.values()].map((v) => ({
        tour: v.tour,
        total_usd: v.total_usd,
        reservas: v.reservas.size,
      })),
      ventas_por_metodo: [...porMetodo.values()].map((v) => ({
        metodo: v.metodo,
        total_usd: v.total_usd.toFixed(2),
        pagos: v.pagos,
      })),
      pagos_pendientes: {
        total_usd: pendientes.reduce((a, p) => a + num(p.monto_usd_equivalente), 0).toFixed(2),
        pagos: pendientes.length,
      },
      reembolsos: {
        total_usd: reembolsosFiltrados.reduce((a, r) => a + num(r.monto_usd), 0).toFixed(2),
        count: reembolsosFiltrados.length,
      },
      ocupacion,
    };
  }

  // =========================================================================
  // Configuración
  // =========================================================================

  async configuracion() {
    const mapa = await this.configService.listar();
    const config = configPublica(new Map(Object.entries(mapa)));

    // Preview de la firma de la empresa: URL firmada temporal del archivo.
    const firmaArchivoId = mapa['firma_empresa_archivo_id'];
    if (firmaArchivoId) {
      try {
        config['firma_empresa_url'] = await this.archivosService.obtenerUrlFirmada(String(firmaArchivoId));
      } catch {
        // El archivo puede no existir en storage; sin preview.
      }
    }

    const [tasas, metodos, terminos, politicas, plantillas, promos, usuarios] = await Promise.all([
      this.tasas.find({ order: { vigente_desde: 'DESC' } }),
      this.metodos.find({ order: { orden: 'ASC' } }),
      this.terminosVersiones.find({ order: { version: 'DESC' } }),
      this.politicas.find(),
      this.plantillas.find(),
      this.promos.find({ order: { creado_en: 'DESC' } }),
      this.usuarios.find(),
    ]);
    const nombres = await this.nombresUsuarios(tasas.map((t) => t.registrada_por));
    const vigente = tasas[0] ?? null;
    return {
      config,
      tasa: tasas.map((t) => ({
        id: t.id,
        valor: String(t.tasa),
        registrada_por: nombres.get(t.registrada_por) ?? 'Sistema',
        registrada_en: iso(t.vigente_desde) ?? new Date().toISOString(),
        vigente: vigente?.id === t.id,
      })),
      metodos: metodos.map((m) => metodoPagoPublico(m)),
      terminos: await Promise.all(terminos.map((v) => this.terminosVersionFe(v.id))),
      politicas: politicas.map((p) => politicaPublica(p)),
      plantillas: plantillas.map((p) => ({
        id: p.id,
        clave: p.clave,
        nombre: p.clave,
        variables: p.variables ?? [],
        cuerpo: p.cuerpo,
      })),
      promos: promos.map((p) => promoPublica(p)),
      usuarios: usuarios.map((u) => this.usuarioFe(u)),
    };
  }

  async guardarConfiguracion(body: Record<string, unknown>, usuarioId: string) {
    // Acepta la forma frontend (config plana) o {clave, valor}.
    const entradas = new Map<string, unknown>();
    if (typeof body.clave === 'string') {
      entradas.set(body.clave, body.valor);
    } else {
      for (const [k, v] of Object.entries(body)) {
        if (['id', 'clave', 'valor'].includes(k)) continue;
        entradas.set(k, v);
      }
    }

    const cambios = new Map<string, unknown>();

    // WhatsApp: `whatsapp_agencia` es la clave canónica. Se escriben las dos
    // para no romper clientes antiguos que todavía lean `agencia_whatsapp`.
    const whatsappBruto =
      entradas.get('whatsapp_agencia') ?? entradas.get('agencia_whatsapp');
    if (whatsappBruto !== undefined) {
      const telefono = normalizarWhatsapp(whatsappBruto);
      cambios.set('whatsapp_agencia', telefono);
      cambios.set('agencia_whatsapp', telefono);
    }

    // Vigencia del enlace: la clave nueva manda; se conserva la antigua como
    // espejo para compatibilidad.
    const enlaceBruto =
      entradas.get('enlace_vigencia_horas') ?? entradas.get('enlace_vigencia_h');
    if (enlaceBruto !== undefined) {
      const horas = leerEnteroConfig(enlaceBruto);
      if (horas === null) {
        throw DomainError.validacion('La vigencia del enlace debe ser un número entero de horas.', [
          {
            campo: 'enlace_vigencia_horas',
            codigo: 'VALIDACION',
            mensaje: 'Escribe un número entero de horas.',
          },
        ]);
      }
      cambios.set('enlace_vigencia_horas', horas);
      cambios.set('enlace_vigencia_h', horas);
    }

    for (const clave of ['minutos_inactividad', 'hold_horas'] as const) {
      if (!entradas.has(clave)) continue;
      const valor = leerEnteroConfig(entradas.get(clave));
      if (valor === null) {
        throw DomainError.validacion('El tiempo de reserva debe ser un número entero.', [
          {
            campo: clave,
            codigo: 'VALIDACION',
            mensaje: 'Escribe un número entero.',
          },
        ]);
      }
      cambios.set(clave, valor);
    }

    for (const [clave, valor] of entradas) {
      if (
        [
          'agencia_whatsapp',
          'whatsapp_agencia',
          'enlace_vigencia_h',
          'enlace_vigencia_horas',
          'minutos_inactividad',
          'hold_horas',
        ].includes(clave)
      ) {
        continue;
      }
      cambios.set(clave, valor);
    }

    const tocaTiempos = [
      'minutos_inactividad',
      'hold_horas',
      'enlace_vigencia_h',
      'enlace_vigencia_horas',
    ].some((clave) => entradas.has(clave));

    if (tocaTiempos) {
      const actuales = await this.configService.listar();
      const minutos =
        leerEnteroConfig(cambios.get('minutos_inactividad') ?? actuales['minutos_inactividad']) ?? NaN;
      const hold = leerEnteroConfig(cambios.get('hold_horas') ?? actuales['hold_horas']) ?? NaN;
      const enlace =
        leerEnteroConfig(
          cambios.get('enlace_vigencia_horas') ??
            actuales['enlace_vigencia_horas'] ??
            actuales['enlace_vigencia_h'],
        ) ?? NaN;
      validarTiemposReserva({
        minutos_inactividad: minutos,
        hold_horas: hold,
        enlace_vigencia_horas: enlace,
      });
    }

    for (const [clave, valor] of cambios) {
      await this.configService.guardar(clave, valor, usuarioId);
    }
    const mapa = await this.configService.listar();
    return configPublica(new Map(Object.entries(mapa)));
  }

  async registrarTasa(body: { valor: string }, usuarioId: string) {
    const tasa = await this.tasas.save(
      this.tasas.create({
        tasa: Number(body.valor).toFixed(4),
        vigente_desde: new Date(),
        registrada_por: usuarioId,
        nota: 'Registrada desde el panel',
      }),
    );
    return {
      id: tasa.id,
      valor: String(tasa.tasa),
      registrada_por: usuarioId,
      registrada_en: iso(tasa.vigente_desde) ?? new Date().toISOString(),
      vigente: true,
    };
  }

  async guardarMetodoPago(body: Record<string, unknown>) {
    const id = body.id ? String(body.id) : null;
    const datosCuenta = {
      items: (body.datos as { etiqueta: string; valor: string; copiable?: boolean }[] | undefined) ?? [],
      instrucciones: body.instrucciones ?? null,
    };
    const camposRequeridos = ((body.campos_requeridos as string[] | undefined) ?? []).map((c) => ({
      clave: c,
      etiqueta: c,
      requerido: true,
    }));
    const datos = {
      clave: id ?? String(body.id ?? body.clave ?? ''),
      nombre: String(body.nombre ?? ''),
      moneda: (String(body.moneda ?? 'USD') === 'VES' ? 'VES' : 'USD') as 'USD' | 'VES',
      datos_cuenta: datosCuenta,
      campos_requeridos: camposRequeridos,
      requiere_comprobante: body.requiere_comprobante !== false,
      solo_operador: body.solo_operador === true,
      activo: body.activo !== false,
      orden: Number(body.orden ?? 0),
    };
    const porClave = await this.metodos.findOne({ where: { clave: datos.clave } });
    if (porClave) {
      Object.assign(porClave, datos);
      await this.metodos.save(porClave);
      return metodoPagoPublico(porClave);
    }
    if (id) {
      const m = await this.metodos.findOne({ where: { id } });
      if (m) {
        Object.assign(m, datos);
        await this.metodos.save(m);
        return metodoPagoPublico(m);
      }
    }
    const existente: MetodoPago | null = null;
    if (existente) {
      Object.assign(existente, datos);
      await this.metodos.save(existente);
      return metodoPagoPublico(existente);
    }
    const m = await this.metodos.save(this.metodos.create(datos));
    return metodoPagoPublico(m);
  }

  async publicarTerminos(body: { titulo: string; cuerpo: string }, usuarioId: string) {
    let plantilla = await this.plantillasTerminos.findOne({ where: { nombre: body.titulo } });
    if (!plantilla) {
      plantilla = await this.plantillasTerminos.save(this.plantillasTerminos.create({ nombre: body.titulo }));
    }
    const versiones = await this.terminosVersiones.find({ where: { plantilla_id: plantilla.id } });
    const maxV = Math.max(0, ...versiones.map((v) => v.version));
    for (const v of versiones.filter((x) => x.estado === 'publicada')) {
      v.estado = 'archivada';
      await this.terminosVersiones.save(v);
    }
    const version = await this.terminosVersiones.save(
      this.terminosVersiones.create({
        plantilla_id: plantilla.id,
        version: maxV + 1,
        contenido: body.cuerpo,
        hash_sha256: createHash('sha256').update(body.cuerpo).digest('hex'),
        estado: 'publicada',
        publicada_en: new Date(),
        publicada_por: usuarioId,
      }),
    );
    const fe = await this.terminosVersionFe(version.id);
    return fe as Record<string, unknown>;
  }

  async guardarPlantilla(body: Record<string, unknown>) {
    const id = body.id ? String(body.id) : null;
    const datos = {
      clave: String(body.clave ?? ''),
      canal: 'whatsapp' as const,
      asunto: (body.nombre as string) ?? null,
      cuerpo: String(body.cuerpo ?? ''),
      variables: (body.variables as string[]) ?? [],
      version: 1,
      activa: body.activo !== false,
    };
    if (id) {
      const p = await this.plantillas.findOne({ where: { id } });
      if (p) {
        Object.assign(p, datos);
        await this.plantillas.save(p);
        return { id: p.id, clave: p.clave, nombre: p.clave, variables: p.variables, cuerpo: p.cuerpo };
      }
    }
    const p = await this.plantillas.save(this.plantillas.create(datos));
    return { id: p.id, clave: p.clave, nombre: p.clave, variables: p.variables, cuerpo: p.cuerpo };
  }

  async guardarPolitica(body: Record<string, unknown>) {
    const id = body.id ? String(body.id) : null;
    const tramos = ((body.tramos as { dias_desde_salida: number; porcentaje_reembolso: number }[] | undefined) ?? []).map(
      (t, i, arr) => {
        const ordenados = [...arr].sort((a, b) => b.dias_desde_salida - a.dias_desde_salida);
        const idx = ordenados.indexOf(t);
        const siguiente = ordenados[idx + 1];
        return {
          dias_min: t.dias_desde_salida,
          dias_max: siguiente ? siguiente.dias_desde_salida - 1 : null,
          reembolso_pct: t.porcentaje_reembolso,
        };
      },
    );
    const datos = { nombre: String(body.nombre ?? ''), tramos };
    if (id) {
      const p = await this.politicas.findOne({ where: { id } });
      if (p) {
        Object.assign(p, datos);
        await this.politicas.save(p);
        return politicaPublica(p);
      }
    }
    const p = await this.politicas.save(this.politicas.create(datos));
    return politicaPublica(p);
  }

  async guardarPromo(body: Record<string, unknown>) {
    const id = body.id ? String(body.id) : null;
    const datos = {
      codigo: String(body.codigo ?? '').toUpperCase(),
      tipo: (body.tipo === 'monto' ? 'monto' : 'porcentaje') as 'porcentaje' | 'monto',
      valor: Number(body.valor ?? 0).toFixed(2),
      tour_id: body.tour_id ? String(body.tour_id) : null,
      desde: body.vigente_desde ? new Date(String(body.vigente_desde)) : null,
      hasta: body.vigente_hasta ? new Date(String(body.vigente_hasta)) : null,
      usos_max: body.usos_max ? Number(body.usos_max) : null,
      usos: Number(body.usos ?? 0),
      activo: body.activo !== false,
    };
    if (id) {
      const p = await this.promos.findOne({ where: { id } });
      if (p) {
        Object.assign(p, datos);
        await this.promos.save(p);
        return promoPublica(p);
      }
    }
    const p = await this.promos.save(this.promos.create(datos));
    return promoPublica(p);
  }

  async guardarUsuario(body: Record<string, unknown>, actor: UsuarioActual) {
    const actorDto = { id: actor.id, roles: actor.roles };
    const id = body.id ? String(body.id) : null;
    if (id) {
      const actualizado = await this.usuariosService.actualizar(
        id,
        {
          ...(typeof body.nombre === 'string' ? { nombre: body.nombre } : {}),
          ...(body.rol ? { roles: [ROL_A_BE[String(body.rol)] ?? 'operador'] as Rol[] } : {}),
          ...(body.activo !== undefined ? { activo: body.activo === true } : {}),
        },
        actorDto,
      );
      return this.usuarioFe(actualizado);
    }
    const [nombre, ...resto] = String(body.nombre ?? 'Usuario').trim().split(/\s+/);
    const creado = await this.usuariosService.crear(
      {
        nombre: nombre ?? 'Usuario',
        ...(resto.length ? { apellido: resto.join(' ') } : {}),
        roles: (body.rol ? [ROL_A_BE[String(body.rol)] ?? 'operador'] : ['operador']) as Rol[],
      },
      actorDto,
    );
    return { ...this.usuarioFe(creado), password_temporal: creado.password_temporal };
  }

  async subirFirmaEmpresa(
    body: { nombre: string; tamano: number; imagen_base64?: string },
    usuarioId: string,
  ) {
    let archivoId: string | null = null;
    if (body.imagen_base64) {
      const dataUrl = String(body.imagen_base64);
      // Formato: data URL "data:image/png;base64,..." o base64 pelado.
      const separador = dataUrl.indexOf(',');
      const cabecera = separador >= 0 ? dataUrl.slice(0, separador) : '';
      const mime = /image\/(png|jpe?g)/.exec(cabecera)?.[0] ?? 'image/png';
      const base64 = separador >= 0 ? dataUrl.slice(separador + 1) : dataUrl;
      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length === 0) {
        throw new DomainError(HttpStatus.UNPROCESSABLE_ENTITY, 'FIRMA_INVALIDA', 'La imagen de la firma está vacía.');
      }
      const nombre = String(body.nombre ?? 'firma-empresa.png');
      archivoId = await this.archivosService.subir(buffer, nombre, mime, 'firma_empresa', usuarioId);
      await this.configService.guardar('firma_empresa_archivo_id', archivoId, usuarioId);
    }
    await this.configService.guardar('firma_empresa_fecha', new Date().toISOString(), usuarioId);
    await this.configService.guardar('firma_empresa_archivo', { nombre: body.nombre, tamano: body.tamano }, usuarioId);
    return { ok: true, fecha: new Date().toISOString(), archivo_id: archivoId };
  }

  // =========================================================================
  // Auditoría y notificaciones
  // =========================================================================

  async auditoria(params?: { entidad?: string; usuario_id?: string; accion?: string }) {
    const qb = this.auditoriaRepo.createQueryBuilder('a').orderBy('a.id', 'DESC').take(200);
    if (params?.entidad) qb.andWhere('a.entidad = :e', { e: params.entidad });
    if (params?.usuario_id) qb.andWhere('a.usuario_id = :u', { u: params.usuario_id });
    if (params?.accion) qb.andWhere('a.accion LIKE :ac', { ac: `%${params.accion}%` });
    const filas = await qb.getMany();
    const nombres = await this.nombresUsuarios(filas.map((f) => f.usuario_id).filter(Boolean) as string[]);
    return filas.map((f) => auditoriaPublica(f, f.usuario_id ? nombres.get(f.usuario_id) : undefined));
  }

  async notificaciones() {
    const filas = await this.notificacionRepo.find({ order: { creado_en: 'DESC' }, take: 50 });
    return filas.map((n) => notificacionPublica(n));
  }

  async marcarNotificacionLeida(id: string) {
    await this.notificacionRepo.update({ id }, { leida: true, leida_en: new Date() });
    return { ok: true };
  }

}
