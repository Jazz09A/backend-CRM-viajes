import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import { sha256Hex } from '../../../common/crypto.util';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import type { ConfiguracionGateway, ReservaRepository } from '../../reservas/application/ports';
import type { ArchivoGateway, VoucherGateway } from './ports';
import type { ContextoGateway, IdempotenciaGateway } from './contexto';
import { validarAbierta, validarHold, validarPasajerosCompletos } from './contexto-helpers';
import { errorValidacion } from '../../reservas/domain/validadores';
import { firmaPublica } from '../../serializacion/serializers';

export class FirmarUC {
  constructor(
    private readonly ctxGw: ContextoGateway,
    private readonly repo: ReservaRepository,
    private readonly idem: IdempotenciaGateway,
    private readonly stateMachine: ReservaStateMachine,
    private readonly config: ConfiguracionGateway,
    private readonly archivos: ArchivoGateway,
    private readonly vouchers: VoucherGateway,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(
    token: string,
    body: Record<string, unknown>,
    ip?: string,
    userAgent?: string,
    idem?: string,
  ) {
    const { reserva } = await this.stateMachine.resolverPorToken(token);

    // Idempotencia (spec §8.2): un reintento con la misma clave devuelve la
    // misma respuesta sin crear otra firma ni repetir la transición.
    const previa = await this.respuestaIdempotente('firma', reserva.id, idem);
    if (previa) return previa;

    const ctx = await this.ctxGw.cargar(reserva.id);
    validarAbierta(ctx.reserva);
    await validarHold(ctx.reserva, this.stateMachine, this.config, this.reloj);

    // Re-valida el grupo: en pendiente_firma aún se pueden editar pasajeros
    // y ninguno puede firmarse con datos incompletos.
    const incompletos = validarPasajerosCompletos(ctx);
    if (incompletos.length > 0) {
      throw new DomainError(422, 'VALIDACION', 'Revisa los datos marcados antes de continuar.', incompletos.map((d) => ({ campo: d.campo, pasajero_ref: d.pasajero_ref, codigo: 'VALIDACION', mensaje: d.mensaje })));
    }

    // Los términos se aceptan una sola vez y la aceptación queda registrada en
    // la reserva (`terminos_version_id`, ver `completarPaso('terminos')`).
    // Exigir `scroll_completo` en cada intento hacía fallar siempre el primero:
    // el cliente firmaba sin haber vuelto a leer los términos en esa sesión
    // (recarga del enlace, otro dispositivo) y el backend lo rechazaba.
    const scrollCompleto = Boolean(body.scroll_completo);
    const terminosYaAceptados = Boolean(ctx.reserva.terminos_version_id);
    if (!scrollCompleto && !terminosYaAceptados) {
      throw new DomainError(422, 'VALIDACION', 'Desplázate hasta el final de los términos para poder firmar.');
    }
    const trazos = (body.trazos ?? {}) as Record<string, unknown>;
    const nTrazos = Number(trazos.n_trazos ?? body.n_trazos ?? 0);
    const longitudPx = Number(trazos.longitud_px ?? body.longitud_px ?? 0);
    const duracionMs = Number(trazos.duracion_ms ?? body.duracion_ms ?? 0);
    if (nTrazos < 1 || longitudPx < 150 || duracionMs < 300) {
      throw new DomainError(422, 'FIRMA_INVALIDA', 'La firma es muy pequeña o muy corta. Firma ocupando más espacio.');
    }

    // El frontend envía `firma_png_base64` (y aceptamos `imagen_png_base64`
    // por compatibilidad). Antes el backend leía sólo el segundo nombre y
    // guardaba archivos de 0 bytes.
    const imagenB64 = String(body.firma_png_base64 ?? body.imagen_png_base64 ?? '');
    if (!imagenB64) {
      throw new DomainError(422, 'FIRMA_INVALIDA', 'No se recibió la imagen de la firma. Intenta de nuevo.');
    }
    if (imagenB64.length > 700_000) {
      throw new DomainError(422, 'FIRMA_INVALIDA', 'La imagen de la firma es demasiado grande.');
    }

    // El frontend envía `version_terminos_id` (y aceptamos
    // `terminos_version_id` por compatibilidad con el contrato anterior).
    // Se usa `||` (no `??`) porque el cliente puede mandar cadena vacía al
    // reabrir el enlace: en ese caso vale lo registrado en la reserva.
    const versionTerminosId = String(
      body.terminos_version_id || body.version_terminos_id || reserva.terminos_version_id || '',
    );
    if (!versionTerminosId) {
      // Sin guard, un id vacío llega a Postgres como cast a uuid → 500.
      throw errorValidacion([{ campo: 'versionTerminosId', mensaje: 'No se identificó la versión de términos.' }]);
    }
    const versionTerminos = await this.repo.buscarTerminosVersion(versionTerminosId);
    if (!versionTerminos) {
      throw errorValidacion([{ campo: 'versionTerminosId', mensaje: 'No se identificó la versión de términos.' }]);
    }

    // Defensa: si ya hay una firma vigente (reintento sin clave o pestaña
    // doble), no se crea otra; se responde con la existente.
    const firmaExistente = await this.repo.buscarFirmaVigente(reserva.id);
    if (firmaExistente) {
      const reservaAhora = await this.repo.buscarReserva(reserva.id);
      const pub = firmaPublica(firmaExistente);
      return { ok: true, hash_imagen: pub.hash_imagen, firmada_en: pub.firmada_en, version: reservaAhora!.version };
    }

    // Archivo de la firma (PNG en base64 → storage privado).
    const base64 = imagenB64.includes(',') ? imagenB64.split(',')[1] : imagenB64;
    const buffer = Buffer.from(base64, 'base64');
    const nombreOriginal = `firma_cliente-${reserva.id}-${this.reloj.ahora().getTime()}.bin`;
    const archivoId = await this.archivos.subir(buffer, nombreOriginal, 'image/png', 'firma_cliente', reserva.id);
    const firma = await this.repo.crearFirma({
      reserva_id: reserva.id,
      vigente: true,
      archivo_id: archivoId,
      hash_imagen: sha256Hex(imagenB64),
      hash_documento: sha256Hex(versionTerminos.contenido),
      contenido_hash: versionTerminos.hash_sha256,
      terminos_version_id: versionTerminos.id,
      ip: (ip ?? '0.0.0.0').slice(0, 45),
      user_agent: (userAgent ?? 'web').slice(0, 500),
      scroll_completo: scrollCompleto,
      trazos: {
        n_trazos: nTrazos,
        longitud_px: longitudPx,
        duracion_ms: duracionMs,
      },
      firmada_en: this.reloj.ahora(),
    });
    await this.stateMachine.transicionar(reserva.id, 'firmar', { tipo: 'cliente' });
    await this.vouchers.procesarPendienteEnSegundoPlano(reserva.id);
    const pub = firmaPublica(firma);

    // La transición incrementó la versión del server (fuente de verdad).
    const reservaNueva = await this.repo.buscarReserva(reserva.id);
    const respuesta: Record<string, unknown> = {
      ok: true,
      hash_imagen: pub.hash_imagen,
      firmada_en: pub.firmada_en,
      version: reservaNueva!.version,
    };
    await this.guardarRespuestaIdempotente('firma', reserva.id, idem, respuesta);
    return respuesta;
  }

  private async respuestaIdempotente(
    endpoint: string,
    reservaId: string,
    clave: string | undefined,
  ): Promise<Record<string, unknown> | null> {
    if (!clave) return null;
    return this.idem.respuesta(this.claveIdempotencia(endpoint, reservaId, clave));
  }

  private async guardarRespuestaIdempotente(
    endpoint: string,
    reservaId: string,
    clave: string | undefined,
    respuesta: Record<string, unknown>,
  ): Promise<void> {
    if (!clave) return;
    await this.idem.guardar(
      this.claveIdempotencia(endpoint, reservaId, clave),
      reservaId,
      endpoint,
      respuesta,
      this.reloj.ahora(),
    );
  }

  private claveIdempotencia(endpoint: string, reservaId: string, clave: string): string {
    return `${endpoint}|${reservaId}|${clave}`.slice(0, 128);
  }
}
