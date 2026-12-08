import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Log interno de errores/warnings para monitoreo (solo superadmin).
 * No es auditoría: sin cadena de hashes, retención por purga.
 */
export class AppLog1796753478711 implements MigrationInterface {
  name = 'AppLog1796753478711';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "app_log" ("id" SERIAL NOT NULL, "ocurrido_en" character varying(30) NOT NULL, "nivel" character varying(10) NOT NULL, "status_code" integer, "codigo" character varying(60), "mensaje" text NOT NULL, "stack" text, "request_id" character varying, "metodo" character varying(10), "ruta" character varying, "usuario_id" uuid, "ip" character varying(45), CONSTRAINT "PK_app_log" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_log_nivel_ocurrido" ON "app_log" ("nivel", "ocurrido_en")`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_app_log_request_id" ON "app_log" ("request_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_app_log_request_id"`);
    await queryRunner.query(`DROP INDEX "IDX_app_log_nivel_ocurrido"`);
    await queryRunner.query(`DROP TABLE "app_log"`);
  }
}
