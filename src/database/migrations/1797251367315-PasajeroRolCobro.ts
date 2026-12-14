import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Rol de cobro por pasajero en salidas `por_pareja`: `pareja` con su
 * `pareja_grupo` (1, 2…) o `individual` para el viajero sin pareja.
 */
export class PasajeroRolCobro1797251367315 implements MigrationInterface {
  name = 'PasajeroRolCobro1797251367315';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "pasajero" ADD "rol_cobro" varchar(12)`,
    );
    await queryRunner.query(
      `ALTER TABLE "pasajero" ADD "pareja_grupo" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "pasajero" DROP COLUMN "pareja_grupo"`);
    await queryRunner.query(`ALTER TABLE "pasajero" DROP COLUMN "rol_cobro"`);
  }
}
