import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppLog, NivelAppLog } from '../../database/entities';
import { patronBusqueda } from '../../common/sql.util';

const MAX_MENSAJE = 1000;
const MAX_STACK = 4000;

export interface EntradaLog {
  nivel: NivelAppLog;
  status_code?: number | null;
  codigo?: string | null;
  mensaje: string;
  stack?: string | null;
  request_id?: string | null;
  metodo?: string | null;
  ruta?: string | null;
  usuario_id?: string | null;
  ip?: string | null;
}

/** Persistencia de logs internos de errores/warnings (solo superadmin). */
@Injectable()
export class LogsService {
  constructor(@InjectRepository(AppLog) private readonly repo: Repository<AppLog>) {}

  /** Fire-and-forget: un fallo del log nunca rompe la request ni el job. */
  async registrar(entrada: EntradaLog): Promise<void> {
    try {
      await this.repo.save(
        this.repo.create({
          ocurrido_en: new Date(),
          nivel: entrada.nivel,
          status_code: entrada.status_code ?? null,
          codigo: entrada.codigo ?? null,
          mensaje: entrada.mensaje.slice(0, MAX_MENSAJE),
          stack: entrada.stack ? entrada.stack.slice(0, MAX_STACK) : null,
          request_id: entrada.request_id ?? null,
          metodo: entrada.metodo ?? null,
          ruta: entrada.ruta ?? null,
          usuario_id: entrada.usuario_id ?? null,
          ip: entrada.ip ?? null,
        }),
      );
    } catch {
      // El monitoreo no puede tirar la operación que lo originó.
    }
  }

  async listar(query: {
    nivel?: string;
    codigo?: string;
    request_id?: string;
    desde?: string;
    hasta?: string;
    q?: string;
  }) {
    const qb = this.repo.createQueryBuilder('l').orderBy('l.id', 'DESC').take(200);
    if (query.nivel === 'error' || query.nivel === 'warn') {
      qb.andWhere('l.nivel = :n', { n: query.nivel });
    }
    if (query.codigo) qb.andWhere('l.codigo = :c', { c: query.codigo });
    if (query.request_id) qb.andWhere('l.request_id = :r', { r: query.request_id });
    if (query.desde) qb.andWhere('l.ocurrido_en >= :d', { d: query.desde });
    if (query.hasta) qb.andWhere('l.ocurrido_en <= :h', { h: query.hasta });
    if (query.q) {
      qb.andWhere('(LOWER(l.mensaje) LIKE :q OR LOWER(l.ruta) LIKE :q)', {
        q: patronBusqueda(query.q),
      });
    }
    const filas = await qb.getMany();
    return filas.map((l) => ({
      id: String(l.id),
      fecha: l.ocurrido_en instanceof Date ? l.ocurrido_en.toISOString() : String(l.ocurrido_en),
      nivel: l.nivel,
      status_code: l.status_code ?? null,
      codigo: l.codigo ?? null,
      mensaje: l.mensaje,
      stack: l.stack ?? null,
      request_id: l.request_id ?? null,
      metodo: l.metodo ?? null,
      ruta: l.ruta ?? null,
      usuario_id: l.usuario_id ?? null,
      ip: l.ip ?? null,
    }));
  }
}
