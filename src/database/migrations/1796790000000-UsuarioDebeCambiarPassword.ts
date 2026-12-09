import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Contraseña temporal: `usuario.debe_cambiar_password` bloquea el panel hasta
 * que el usuario cambie la contraseña entregada en el alta (o regenerada).
 */
export class UsuarioDebeCambiarPassword1796790000000 implements MigrationInterface {
  name = 'UsuarioDebeCambiarPassword1796790000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "usuario" ADD COLUMN "debe_cambiar_password" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "usuario" DROP COLUMN "debe_cambiar_password"`);
  }
}
