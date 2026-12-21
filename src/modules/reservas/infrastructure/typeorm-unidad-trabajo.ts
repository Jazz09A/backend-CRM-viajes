import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { HandleTx, ReservaTxRepo, UnidadTrabajo } from '../application/ports';
import { TypeOrmReservaTx } from './typeorm-reserva-tx';

@Injectable()
export class TypeOrmUnidadTrabajo implements UnidadTrabajo {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  ejecutar<T>(fn: (tx: HandleTx, repo: ReservaTxRepo) => Promise<T>): Promise<T> {
    return this.ds.transaction((em) =>
      fn(em, new TypeOrmReservaTx(em, this.ds.options.type)),
    );
  }
}
