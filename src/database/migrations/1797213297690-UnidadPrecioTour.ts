import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Unidad de cobro del tour (`por_persona`/`por_pareja`), congelada en la
 * salida, más la tarifa del pasajero sin pareja en las matrices de precios.
 */
export class UnidadPrecioTour1797213297690 implements MigrationInterface {
  name = 'UnidadPrecioTour1797213297690';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tour" ADD "unidad_precio" varchar(20) NOT NULL DEFAULT 'por_persona'`,
    );
    await queryRunner.query(
      `ALTER TABLE "fecha_tour" ADD "unidad_precio" varchar(20) NOT NULL DEFAULT 'por_persona'`,
    );
    await queryRunner.query(
      `ALTER TABLE "tour_precio" ADD "precio_individual_usd" numeric(12,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "tarifa" ADD "precio_individual_usd" numeric(12,2)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "tarifa" DROP COLUMN "precio_individual_usd"`);
    await queryRunner.query(`ALTER TABLE "tour_precio" DROP COLUMN "precio_individual_usd"`);
    await queryRunner.query(`ALTER TABLE "fecha_tour" DROP COLUMN "unidad_precio"`);
    await queryRunner.query(`ALTER TABLE "tour" DROP COLUMN "unidad_precio"`);
  }
}
