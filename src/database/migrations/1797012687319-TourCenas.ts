import { MigrationInterface, QueryRunner } from 'typeorm';

/** Cenas del viaje: contenido descriptivo sólo para tours full_day. */
export class TourCenas1797012687319 implements MigrationInterface {
  name = 'TourCenas1797012687319';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "tour" ADD "cenas" text NOT NULL DEFAULT '[]'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "tour" DROP COLUMN "cenas"`);
  }
}
