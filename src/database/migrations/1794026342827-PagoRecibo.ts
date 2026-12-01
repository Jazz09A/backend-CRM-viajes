import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Comprobante de pago (PDF) por abono.
 *
 * `pago.comprobante_archivo_id` guarda la imagen que sube/reporta el cliente;
 * el recibo que genera la agencia necesita su propia columna para no pisarla.
 */
export class PagoRecibo1794026342827 implements MigrationInterface {
  name = 'PagoRecibo1794026342827';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE pago ADD COLUMN recibo_archivo_id uuid`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE pago DROP COLUMN recibo_archivo_id`);
  }
}
