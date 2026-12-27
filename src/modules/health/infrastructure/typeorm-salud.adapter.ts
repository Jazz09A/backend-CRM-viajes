import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { SaludPort } from '../application/ports';

@Injectable()
export class TypeOrmSaludAdapter implements SaludPort {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async ping() {
    await this.ds.query('SELECT 1');
  }
}
