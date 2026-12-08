import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Verificación del correo del titular por OTP.
 *
 * - `email_otp`: códigos de 6 dígitos (hash HMAC) con TTL de 10 min.
 * - `email_verificacion`: tokens de un solo uso (30 min) que certifican el
 *   correo tras verificar el OTP.
 * - `reserva.correo_verificado` / `correo_verificado_en`: correo certificado
 *   del titular, requisito para completar el paso "titular" y destino del
 *   voucher.
 */
export class OtpCorreoVerificado1794026342828 implements MigrationInterface {
  name = 'OtpCorreoVerificado1794026342828';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "email_otp" ("id" uuid NOT NULL, "correo" character varying(254) NOT NULL, "hash_codigo" character varying(128) NOT NULL, "intentos" integer NOT NULL DEFAULT 0, "expira_en" character varying(30) NOT NULL, "consumido_en" character varying(30), "creado_en" character varying(30) NOT NULL, CONSTRAINT "PK_email_otp" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_email_otp_correo" ON "email_otp" ("correo")`);
    await queryRunner.query(`CREATE INDEX "IDX_email_otp_creado_en" ON "email_otp" ("creado_en")`);

    await queryRunner.query(
      `CREATE TABLE "email_verificacion" ("id" uuid NOT NULL, "correo" character varying(254) NOT NULL, "hash_token" character varying(128) NOT NULL, "expira_en" character varying(30) NOT NULL, "usado_en" character varying(30), "creado_en" character varying(30) NOT NULL, CONSTRAINT "PK_email_verificacion" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_email_verificacion_correo" ON "email_verificacion" ("correo")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_email_verificacion_creado_en" ON "email_verificacion" ("creado_en")`,
    );

    await queryRunner.query(`ALTER TABLE "reserva" ADD COLUMN "correo_verificado" character varying(254)`);
    await queryRunner.query(`ALTER TABLE "reserva" ADD COLUMN "correo_verificado_en" character varying(30)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "reserva" DROP COLUMN "correo_verificado_en"`);
    await queryRunner.query(`ALTER TABLE "reserva" DROP COLUMN "correo_verificado"`);
    await queryRunner.query(`DROP INDEX "IDX_email_verificacion_creado_en"`);
    await queryRunner.query(`DROP INDEX "IDX_email_verificacion_correo"`);
    await queryRunner.query(`DROP TABLE "email_verificacion"`);
    await queryRunner.query(`DROP INDEX "IDX_email_otp_creado_en"`);
    await queryRunner.query(`DROP INDEX "IDX_email_otp_correo"`);
    await queryRunner.query(`DROP TABLE "email_otp"`);
  }
}