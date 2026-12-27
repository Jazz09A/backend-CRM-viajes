import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { FechaTour, Pago, Reserva, Tour } from '../../../database/entities';
import type { DashboardGateway } from '../application/ports';

@Injectable()
export class TypeOrmDashboardGateway implements DashboardGateway {
  constructor(
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(FechaTour) private readonly fechas: Repository<FechaTour>,
    @InjectRepository(Pago) private readonly pagos: Repository<Pago>,
    @InjectRepository(Tour) private readonly tours: Repository<Tour>,
  ) {}

  resumenPorEstado() {
    return this.reservas
      .createQueryBuilder('r')
      .select('r.estado', 'estado')
      .addSelect('COUNT(*)', 'n')
      .addSelect("MIN(CASE WHEN r.estado = 'pendiente_pago' THEN r.creado_en END)", 'min_pendiente')
      .groupBy('r.estado')
      .getRawMany<{ estado: string; n: string | number; min_pendiente: string | Date | null }>();
  }

  fechasPublicadas() {
    return this.fechas.find({ where: { estado: 'publicada' }, order: { fecha_salida: 'ASC' } });
  }

  pagosAprobadosDesde(desdeIso: string) {
    return this.pagos
      .createQueryBuilder('p')
      .select('p.reserva_id', 'reserva_id')
      .addSelect('p.monto_usd_equivalente', 'monto')
      .addSelect('p.validado_en', 'validado_en')
      .where('p.estado = :e', { e: 'aprobado' })
      .andWhere('p.validado_en >= :d', { d: desdeIso })
      .getRawMany<{ reserva_id: string; monto: string | number; validado_en: string | Date | null }>();
  }

  porExpirar(limiteIso: string, take: number) {
    return this.reservas
      .createQueryBuilder('r')
      .where('r.expira_en IS NOT NULL')
      .andWhere('r.expira_en < :limite', { limite: limiteIso })
      .andWhere('r.estado NOT IN (:...est)', {
        est: ['confirmada', 'completada', 'cancelada', 'expirada'],
      })
      .orderBy('r.expira_en', 'ASC')
      .take(take)
      .getMany();
  }

  toursPorIds(ids: string[]) {
    return ids.length ? this.tours.find({ where: { id: In(ids) } }) : Promise.resolve([]);
  }

  porConfirmar(take: number) {
    return this.reservas.find({
      where: { estado: 'pendiente_pago' },
      order: { creado_en: 'ASC' },
      take,
    });
  }
}
