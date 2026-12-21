import { createHash, randomUUID } from 'crypto';
import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import { cifrarTexto, descifrarONull, indiceDocumento, ultimos4 } from '../../../common/datos-sensibles';
import type { FechaTour, Pasajero, Reserva, Tarifa } from '../../../database/entities';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import type { ConfiguracionGateway, ReservaRepository } from '../../reservas/application/ports';
import type { ArchivoGateway, ClienteGateway, CorreoEstado } from './ports';
import { edadEn } from '../../reservas/domain/tipos';
import { categoriaPorEdad } from '../../reservas/domain/precio';
import {
  validarCorreo,
  validarDocumento,
  validarDocumentosUnicos,
  validarFechaNacimiento,
  validarNombre,
  validarTelefono,
} from '../../reservas/domain/validadores';
import { CATEGORIA_A_BE, CATEGORIA_A_FE } from '../../serializacion/serializers';

const ESTADOS_CERRADOS = new Set(['cancelada', 'expirada', 'completada']);
const MIME_FOTO_DOC = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_FOTO_DOC_BYTES = 5 * 1024 * 1024;

export class GuardarTitularUC {
  constructor(
    private readonly repo: ReservaRepository,
    private readonly stateMachine: ReservaStateMachine,
    private readonly clientes: ClienteGateway,
    private readonly archivos: ArchivoGateway,
    private readonly configuracion: ConfiguracionGateway,
    private readonly correo: CorreoEstado,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(token: string, body: Record<string, unknown>, version?: number) {
    const { reserva } = await this.stateMachine.resolverPorToken(token);
    const pasajeros = await this.repo.listarPasajeros(reserva.id);
    const fecha = await this.repo.buscarFechaTour(reserva.fecha_tour_id);
    if (!fecha) throw DomainError.enlaceInvalido();
    const tarifas = await this.repo.listarTarifas(fecha.id);

    this.validarAbierta(reserva);
    await this.validarHold(reserva);
    this.validarVersion(reserva, version);

    const datos = {
      nombre: String(body.nombre ?? ''),
      tipo_doc: String(body.tipo_doc ?? 'V').toUpperCase(),
      documento: String(body.documento ?? ''),
      fecha_nacimiento: String(body.fecha_nacimiento ?? ''),
      correo: String(body.correo ?? ''),
      telefono: String(body.telefono ?? ''),
      contacto_emergencia_nombre: body.contacto_emergencia_nombre ? String(body.contacto_emergencia_nombre) : undefined,
      contacto_emergencia_telefono: body.contacto_emergencia_telefono ? String(body.contacto_emergencia_telefono) : undefined,
    };

    const detalles: { campo: string; pasajero_ref?: string; mensaje: string }[] = [];
    const nombre = validarNombre(datos.nombre);
    if (!nombre.ok) detalles.push({ campo: 'nombre', mensaje: nombre.mensaje! });
    const doc = validarDocumento(datos.tipo_doc === 'OTRO' ? 'OTRO' : datos.tipo_doc, datos.documento);
    if (!doc.ok) detalles.push({ campo: 'documento', mensaje: doc.mensaje! });
    const correo = validarCorreo(datos.correo);
    if (!correo.ok) detalles.push({ campo: 'correo', mensaje: correo.mensaje! });
    const telefono = validarTelefono(datos.telefono);
    if (!telefono.ok) detalles.push({ campo: 'telefono', mensaje: telefono.mensaje! });
    if (!datos.fecha_nacimiento) {
      detalles.push({ campo: 'fecha_nacimiento', mensaje: 'Escribe la fecha de nacimiento.' });
    } else {
      const fn = validarFechaNacimiento(datos.fecha_nacimiento, this.reloj.ahora());
      if (!fn.ok) detalles.push({ campo: 'fecha_nacimiento', mensaje: fn.mensaje! });
    }

    const edad = datos.fecha_nacimiento ? edadEn(datos.fecha_nacimiento, fecha.fecha_salida) : null;
    if (edad !== null && edad < 18) {
      throw new DomainError(422, 'TITULAR_MENOR_DE_EDAD', 'El titular debe ser mayor de 18 años. Pide a un adulto responsable que haga la reserva.', [
        { campo: 'fecha_nacimiento', codigo: 'TITULAR_MENOR_DE_EDAD', mensaje: 'El titular debe ser mayor de 18 años. Pide a un adulto responsable que haga la reserva.' },
      ]);
    }

    const docNormalizado =
      datos.tipo_doc === 'OTRO' || datos.tipo_doc === 'P'
        ? datos.documento.trim().toUpperCase()
        : datos.documento.replace(/\D/g, '');
    const otros = pasajeros.filter((p) => !p.es_titular).map((p) => ({
      tipo_doc: (p.tipo_doc ?? 'otro').toUpperCase(),
      documento: descifrarONull(p.documento_enc),
    }));
    const dup = validarDocumentosUnicos([{ tipo_doc: datos.tipo_doc, documento: docNormalizado }, ...otros]);
    if (!dup.ok) {
      throw new DomainError(422, 'DOCUMENTO_DUPLICADO', 'Este documento ya está en la reserva.', [
        { campo: 'documento', codigo: 'DOCUMENTO_DUPLICADO', mensaje: 'Este documento ya está en la reserva.' },
      ]);
    }

    if (detalles.length > 0) {
      throw new DomainError(422, 'VALIDACION', 'Revisa los datos marcados antes de continuar.', detalles.map((d) => ({ campo: d.campo, pasajero_ref: d.pasajero_ref, codigo: 'VALIDACION', mensaje: d.mensaje })));
    }

    let titular = pasajeros.find((p) => p.es_titular);
    if (!titular) {
      titular = {
        reserva_id: reserva.id,
        orden: 0,
        es_titular: true,
        ref_cliente: randomUUID(),
        nombre: '',
        tipo_doc: 'otro',
        categoria: 'adulto',
        respuestas: {},
      } as Pasajero;
      pasajeros.push(titular);
    }

    titular.nombre = datos.nombre.trim();
    titular.tipo_doc = datos.tipo_doc === 'OTRO' ? 'otro' : (datos.tipo_doc as 'V' | 'E' | 'P');
    titular.documento_enc = cifrarTexto(docNormalizado);
    titular.documento_idx = indiceDocumento(datos.tipo_doc === 'OTRO' ? 'OTRO' : datos.tipo_doc, docNormalizado);
    titular.documento_ultimos4 = ultimos4(docNormalizado);
    titular.fecha_nacimiento_enc = cifrarTexto(datos.fecha_nacimiento);
    titular.edad_al_viaje = edad;
    titular.categoria = CATEGORIA_A_BE(this.categoriaDe(titular, tarifas, fecha));
    titular.telefono = datos.telefono;
    titular.correo = datos.correo;
    titular.emergencia_nombre = datos.contacto_emergencia_nombre ?? null;
    titular.emergencia_telefono = datos.contacto_emergencia_telefono ?? null;
    // Foto del documento: se procesa sólo si el cliente la envía en esta
    // llamada (la reenvía únicamente cuando cambió).
    const fotoTitular = await this.fotoDocumentoEntrada(
      reserva.id,
      body.documento_imagen,
      titular.documento_imagen_id,
    );
    if (fotoTitular !== undefined) titular.documento_imagen_id = fotoTitular;
    if (titular.id) {
      await this.repo.guardarPasajero(titular);
    } else {
      await this.repo.crearPasajero(titular);
    }

    // Si el correo del titular cambia respecto al que se verificó, la
    // verificación deja de ser válida — salvo que ese correo ya se haya
    // verificado antes con el mismo documento: el OTP es una sola vez por
    // persona+correo y se hereda entre reservas.
    if (this.correo.habilitado) {
      const correoTitular = datos.correo.trim().toLowerCase();
      const correoVerificado = (reserva.correo_verificado ?? '').trim().toLowerCase();
      if (correoVerificado !== correoTitular) {
        reserva.correo_verificado = null;
        reserva.correo_verificado_en = null;
        if (
          correoTitular &&
          titular.documento_idx &&
          (await this.correoYaVerificadoConDocumento(titular.documento_idx, correoTitular, reserva.id))
        ) {
          reserva.correo_verificado = correoTitular;
          reserva.correo_verificado_en = this.reloj.ahora();
        }
      }
    }

    reserva.version += 1;
    reserva.ultima_actividad_en = this.reloj.ahora();
    await this.tocarInactividad(reserva);
    await this.repo.guardarReserva(reserva);
    await this.sincronizarClientes(reserva.id);
    // Devuelve el id de la foto para que el cliente sepa que quedó guardada.
    return {
      version: reserva.version,
      documento_imagen_id: titular.documento_imagen_id ?? null,
      correo_verificado: reserva.correo_verificado ?? null,
    };
  }

  private validarAbierta(reserva: Reserva) {
    if (ESTADOS_CERRADOS.has(reserva.estado)) {
      throw new DomainError(409, 'RESERVA_CERRADA', 'Esta reserva ya está cerrada.');
    }
  }

  private validarVersion(reserva: Reserva, version?: number) {
    if (typeof version === 'number' && version !== reserva.version) {
      throw new DomainError(409, 'VERSION_DESACTUALIZADA', 'Se actualizó en otro dispositivo. Revisamos tus datos.');
    }
  }

  private async validarHold(reserva: Reserva) {
    if (!reserva.expira_en) return;
    if (reserva.estado_pago === 'reportado' || reserva.estado === 'pago_en_verificacion') return;
    if (new Date(reserva.expira_en).getTime() < this.reloj.ahora().getTime() && reserva.estado !== 'confirmada') {
      // Expira la reserva y libera el hold (el cliente ve P-12).
      try {
        await this.stateMachine.transicionar(reserva.id, 'expirar', { tipo: 'sistema' });
      } catch {
        // Si el estado no admite expiración, igual respondemos vencido.
      }
      const whatsapp = (await this.configuracion.obtener('whatsapp_agencia')) as string | null;
      throw DomainError.reservaExpirada(whatsapp ?? undefined);
    }
  }

  private async tocarInactividad(reserva: Reserva): Promise<void> {
    if (reserva.estado === 'en_registro') {
      reserva.expira_en = await this.stateMachine.ventanaInactividad();
    }
  }

  private categoriaDe(p: Pasajero, tarifas: Tarifa[], fecha: FechaTour): string {
    const nac = descifrarONull(p.fecha_nacimiento_enc);
    const cat = categoriaPorEdad(
      tarifas.map((t) => ({ categoria: CATEGORIA_A_FE(t.categoria), edad_min: t.edad_min, edad_max: t.edad_max })),
      fecha.fecha_salida,
      nac,
    );
    return cat ?? 'Adulto';
  }

  private async correoYaVerificadoConDocumento(
    documentoIdx: string,
    correo: string,
    excluirReservaId: string,
  ): Promise<boolean> {
    const titulares = await this.repo.listarTitularesPorDocumentoIdx(documentoIdx);
    const reservaIds = titulares
      .filter(
        (p) => p.reserva_id !== excluirReservaId && (p.correo ?? '').trim().toLowerCase() === correo,
      )
      .map((p) => p.reserva_id);
    if (!reservaIds.length) return false;
    const previa = await this.repo.buscarReservaPorCorreoVerificado(reservaIds, correo);
    return previa !== null;
  }

  private async sincronizarClientes(reservaId: string): Promise<void> {
    const reserva = await this.repo.buscarReserva(reservaId);
    const pasajeros = await this.repo.listarPasajeros(reservaId);
    if (!reserva || !pasajeros.length) return;

    const titular = pasajeros.find((p) => p.es_titular);
    let clienteTitularId: string | null = null;

    for (const p of pasajeros) {
      if (!p.documento_idx) continue;
      const apellido = p.nombre.trim().split(/\s+/).pop() ?? p.nombre.trim();
      let cliente = await this.clientes.buscarPorDocIdx(p.documento_idx);
      if (!cliente) {
        cliente = this.clientes.crear({ doc_idx: p.documento_idx, nombre_ultimo: apellido });
      } else if (cliente.nombre_ultimo !== apellido) {
        cliente.nombre_ultimo = apellido;
      }
      cliente = await this.clientes.guardar(cliente);
      if (p === titular) clienteTitularId = cliente.id;
    }

    if (clienteTitularId && reserva.cliente_id !== clienteTitularId) {
      reserva.cliente_id = clienteTitularId;
      await this.repo.guardarReserva(reserva);
    }
  }

  /**
   * Resuelve la foto enviada en un payload: `undefined` = no se envió (no
   * toca el valor guardado), `null` = el cliente la quitó, objeto = imagen
   * nueva que se guarda.
   */
  private async fotoDocumentoEntrada(
    reservaId: string,
    entrada: unknown,
    archivoActualId?: string | null,
  ): Promise<string | null | undefined> {
    if (entrada === undefined) return undefined;
    if (entrada === null) return null;
    return this.guardarFotoDocumento(reservaId, entrada, archivoActualId);
  }

  /**
   * Foto del documento de identidad: se guarda en el storage privado
   * (proposito `documento_identidad`) y devuelve su `archivo_id`.
   * Rechaza formatos fuera de la política (415) y tamaños > 5 MB (413).
   */
  private async guardarFotoDocumento(
    reservaId: string,
    entrada: unknown,
    archivoActualId?: string | null,
  ): Promise<string> {
    const datos = (entrada && typeof entrada === 'object' ? entrada : {}) as { data?: unknown; tipo?: unknown };
    const data = typeof datos.data === 'string' ? datos.data : '';
    const tipo = String(datos.tipo ?? '').toLowerCase().split(';')[0];
    if (!data || !MIME_FOTO_DOC.has(tipo)) {
      throw new DomainError(
        415,
        'ARCHIVO_TIPO_INVALIDO',
        'Formato no permitido: usa una foto JPG, PNG o WebP, o un PDF.',
        [{ campo: 'documento_imagen', codigo: 'ARCHIVO_TIPO_INVALIDO', mensaje: 'Formato no permitido: usa una foto JPG, PNG o WebP, o un PDF.' }],
      );
    }
    const base64 = data.includes(',') ? data.split(',')[1] : data;
    const buffer = Buffer.from(base64, 'base64');
    if (!buffer.length) {
      throw new DomainError(422, 'VALIDACION', 'No pudimos leer la foto del documento. Tómala de nuevo.', [
        { campo: 'documento_imagen', codigo: 'VALIDACION', mensaje: 'No pudimos leer la foto del documento. Tómala de nuevo.' },
      ]);
    }
    if (buffer.length > MAX_FOTO_DOC_BYTES) {
      throw new DomainError(413, 'ARCHIVO_GRANDE', 'La foto del documento supera el máximo de 5 MB.', [
        { campo: 'documento_imagen', codigo: 'ARCHIVO_GRANDE', mensaje: 'La foto del documento supera el máximo de 5 MB.' },
      ]);
    }
    // Idempotencia: si es exactamente la misma imagen que ya está guardada,
    // se conserva el archivo actual (evita duplicados en cada autoguardado).
    const sha = createHash('sha256').update(buffer).digest('hex');
    if (archivoActualId) {
      const shaActual = await this.archivos.sha256De(archivoActualId);
      if (shaActual === sha) return archivoActualId;
    }
    const nombreOriginal = `documento_identidad-${reservaId}-${this.reloj.ahora().getTime()}.bin`;
    return this.archivos.subir(buffer, nombreOriginal, tipo, 'documento_identidad', reservaId);
  }
}
