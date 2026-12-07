import { BeforeInsert, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { IsoDateTransformer } from '../columns';

/**
 * Código OTP de 6 dígitos enviado por correo para verificar el titular.
 *
 * Se guarda sólo el hash HMAC-SHA256 (`hash_codigo`), nunca el texto plano.
 * Límites: máximo 5 solicitudes/hora por correo, cooldown de 60 s, máximo 5
 * intentos de verificación y TTL de 10 minutos.
 */
@Entity('email_otp')
export class EmailOtp extends BaseEntity {
  @Index()
  @Column({ type: 'varchar', length: 254 }) correo!: string;

  /** HMAC-SHA256(OTP_SECRET, `${correo}:${codigo}`). */
  @Column({ type: 'varchar', length: 128 }) hash_codigo!: string;

  @Column({ type: 'int', default: 0 }) intentos!: number;

  @Column({ type: 'varchar', length: 30, transformer: IsoDateTransformer }) expira_en!: Date;

  @Column({ type: 'varchar', length: 30, nullable: true, transformer: IsoDateTransformer })
  consumido_en?: Date | null;

  @Index()
  @Column({ type: 'varchar', length: 30, transformer: IsoDateTransformer }) creado_en!: Date;

  @BeforeInsert()
  inicializarCreadoEn() {
    if (!this.creado_en) this.creado_en = new Date();
  }
}

/**
 * Token de verificación del correo (30 min), un solo uso.
 *
 * Se obtiene tras verificar correctamente el OTP y se guarda únicamente su
 * hash. El token en claro viaja al cliente; con él se marca el correo del
 * titular como verificado en `reserva.correo_verificado`.
 */
@Entity('email_verificacion')
export class EmailVerificacion extends BaseEntity {
  @Index()
  @Column({ type: 'varchar', length: 254 }) correo!: string;

  @Column({ type: 'varchar', length: 128 }) hash_token!: string;

  @Column({ type: 'varchar', length: 30, transformer: IsoDateTransformer }) expira_en!: Date;

  @Column({ type: 'varchar', length: 30, nullable: true, transformer: IsoDateTransformer })
  usado_en?: Date | null;

  @Index()
  @Column({ type: 'varchar', length: 30, transformer: IsoDateTransformer }) creado_en!: Date;

  @BeforeInsert()
  inicializarCreadoEn() {
    if (!this.creado_en) this.creado_en = new Date();
  }
}