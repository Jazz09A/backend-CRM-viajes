import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { AppConfig } from '../../config/configuration';
import { Archivo } from '../../database/entities';
import { createStorageAdapter } from './storage/storage.factory';
import { ArchivoStorage } from './storage/storage.types';
import { LocalStorageAdapter } from './storage/local-storage.adapter';
import { AuditoriaService } from '../auditoria/auditoria.service';

@Injectable()
export class ArchivosService {
  private readonly storage: ArchivoStorage;
  private readonly signedUrlTtl: number;

  constructor(
    @InjectRepository(Archivo) private readonly archivos: Repository<Archivo>,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly auditoria: AuditoriaService,
  ) {
    this.storage = createStorageAdapter(config);
    this.signedUrlTtl = config.get('signedUrlTtlSeconds', { infer: true });
  }

  /**
   * Sube un archivo, crea el registro Archivo y devuelve el ID.
   */
  async subir(
    buffer: Buffer,
    nombreOriginal: string,
    mimeType: string,
    proposito: Archivo['proposito'],
    subidoPor?: string,
    reservaId?: string,
  ): Promise<string> {
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const bucketKey = `${proposito}/${sha256.slice(0, 8)}-${nombreOriginal}`;

    await this.storage.put(bucketKey, buffer, mimeType);

    // `bucket_key` tiene índice único y depende sólo del contenido + nombre:
    // volver a subir el mismo archivo (p. ej. la firma de la empresa) chocaba
    // con el registro existente y estallaba en 500 ERROR_INTERNO. Al ser la
    // misma imagen, se reutiliza el registro en lugar de reinsertarlo; el
    // `put` de arriba además repone el archivo si faltaba en el storage.
    const existente = await this.archivos.findOne({ where: { bucket_key: bucketKey } });
    if (existente) {
      let cambio = false;
      if (existente.subido_por == null && subidoPor) {
        existente.subido_por = subidoPor;
        cambio = true;
      }
      if (existente.reserva_id == null && reservaId) {
        existente.reserva_id = reservaId;
        cambio = true;
      }
      if (cambio) await this.archivos.save(existente);
      return existente.id;
    }

    const archivo = this.archivos.create({
      bucket_key: bucketKey,
      mime_real: mimeType,
      tamano_bytes: buffer.length,
      sha256,
      proposito,
      estado: 'limpio',
      subido_por: subidoPor,
      reserva_id: reservaId,
    });

    const guardado = await this.archivos.save(archivo);
    return guardado.id;
  }

  async obtener(archivoId: string): Promise<Archivo | null> {
    return this.archivos.findOne({ where: { id: archivoId } });
  }

  /**
   * Genera una URL firmada temporal para descarga. Con `usuarioId` registra
   * en auditoría la consulta de fotos de documento de identidad (SPEC/SEG).
   */
  async obtenerUrlFirmada(archivoId: string, usuarioId?: string): Promise<string> {
    const archivo = await this.archivos.findOne({ where: { id: archivoId } });
    if (!archivo) throw new Error('Archivo no encontrado');
    const url = this.storage.signedDownloadUrl(archivo.bucket_key, this.signedUrlTtl);
    if (usuarioId && archivo.proposito === 'documento_identidad') {
      await this.auditoria.registrar({
        actorTipo: 'usuario',
        usuarioId,
        entidad: 'archivo',
        entidadId: archivoId,
        accion: 'archivo.foto_documento_consultada',
      });
    }
    return url;
  }

  /**
   * Sirve un archivo local verificando la firma HMAC de la URL.
   * Devuelve null si el driver no es local o la firma no es válida.
   */
  async descargarLocal(
    key: string,
    exp: number,
    sig: string,
  ): Promise<{ buffer: Buffer; mime: string } | null> {
    if (!(this.storage instanceof LocalStorageAdapter)) return null;
    if (!this.storage.verificarFirma(key, exp, sig)) return null;
    const archivo = await this.archivos.findOne({ where: { bucket_key: key } });
    let buffer: Buffer;
    try {
      buffer = await this.storage.getBuffer(key);
    } catch {
      // El archivo ya no está en el storage: 404 en vez de un 500 opaco.
      return null;
    }
    return { buffer, mime: archivo?.mime_real ?? 'application/octet-stream' };
  }

  /**
   * ¿El archivo sigue en el storage? (sólo consulta el tamaño, no lo descarga).
   * Se usa para no prometer una URL firmada de un archivo que ya no existe.
   */
  async existe(archivoId: string): Promise<boolean> {
    try {
      const archivo = await this.archivos.findOne({ where: { id: archivoId } });
      if (!archivo) return false;
      const head = await this.storage.head(archivo.bucket_key);
      return head !== null;
    } catch {
      return false;
    }
  }

  /**
   * Lee el contenido binario de un archivo (uso interno del servidor).
   */
  async obtenerBuffer(archivoId: string): Promise<{ buffer: Buffer; mime: string }> {
    const archivo = await this.archivos.findOne({ where: { id: archivoId } });
    if (!archivo) throw new Error('Archivo no encontrado');
    const buffer = await this.storage.getBuffer(archivo.bucket_key);
    return { buffer, mime: archivo.mime_real ?? 'application/octet-stream' };
  }

  /**
   * Elimina el archivo del storage y marca el registro como eliminado (o borra).
   */
  async eliminar(archivoId: string): Promise<void> {
    const archivo = await this.archivos.findOne({ where: { id: archivoId } });
    if (!archivo) return;
    await this.storage.delete(archivo.bucket_key);
    await this.archivos.remove(archivo);
  }
}
