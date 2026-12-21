import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Archivo, Cliente } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { ArchivosService } from '../../archivos/archivos.service';
import type { ArchivoGateway, ClienteGateway } from '../application/ports';

@Injectable()
export class TypeOrmClienteGateway implements ClienteGateway {
  constructor(@InjectRepository(Cliente) private readonly clientes: Repository<Cliente>) {}

  buscarPorDocIdx(docIdx: string) {
    return this.clientes.findOne({ where: { doc_idx: docIdx } });
  }

  crear(datos: Partial<Cliente>) {
    return this.clientes.create(datos);
  }

  guardar(cliente: Cliente) {
    return this.clientes.save(cliente);
  }
}

@Injectable()
export class PublicoArchivoGateway implements ArchivoGateway {
  constructor(
    private readonly archivosService: ArchivosService,
    @InjectRepository(Archivo) private readonly archivos: Repository<Archivo>,
  ) {}

  async sha256De(archivoId: string) {
    const archivo = await this.archivos.findOne({ where: { id: archivoId } });
    return archivo?.sha256 ?? null;
  }

  async subir(buffer: Buffer, nombre: string, mime: string, proposito: string, reservaId: string) {
    const id = await this.archivosService.subir(
      buffer,
      nombre,
      mime,
      proposito as Archivo['proposito'],
      undefined,
      reservaId,
    );
    const archivo = await this.archivos.findOne({ where: { id } });
    if (!archivo) throw DomainError.noEncontrado('Archivo');
    return id;
  }
}
