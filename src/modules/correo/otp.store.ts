import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { EmailOtp, EmailVerificacion } from '../../database/entities/correo.entities';
import { EmailLog } from '../../database/entities';

/**
 * Persistencia de códigos OTP, tokens de verificación y registro de correos.
 */
@Injectable()
export class EmailOtpStore {
  constructor(
    @InjectRepository(EmailOtp) private readonly repo: Repository<EmailOtp>,
    @InjectRepository(EmailVerificacion) private readonly verifRepo: Repository<EmailVerificacion>,
    @InjectRepository(EmailLog) private readonly emailLogRepo: Repository<EmailLog>,
  ) {}

  async findLatest(email: string): Promise<EmailOtp | null> {
    return this.repo.findOne({ where: { correo: email }, order: { creado_en: 'DESC' } });
  }

  async countSince(email: string, since: Date): Promise<number> {
    return this.repo.count({ where: { correo: email, creado_en: MoreThan(since) } });
  }

  async saveOtp(data: {
    correo: string;
    hash_codigo: string;
    expira_en: Date;
    intentos: number;
    creado_en: Date;
  }): Promise<EmailOtp> {
    return this.repo.save(this.repo.create(data));
  }

  async incrementAttempts(id: string): Promise<void> {
    await this.repo.increment({ id }, 'intentos', 1);
  }

  async consume(id: string): Promise<void> {
    await this.repo.update(id, { consumido_en: new Date() });
  }

  async delete(id: string): Promise<void> {
    await this.repo.delete(id);
  }

  async saveVerification(data: {
    correo: string;
    hash_token: string;
    expira_en: Date;
    creado_en: Date;
  }): Promise<void> {
    await this.verifRepo.save(this.verifRepo.create({ ...data, usado_en: null }));
  }

  async findVerification(hashToken: string, email: string): Promise<EmailVerificacion | null> {
    return this.verifRepo.findOne({ where: { correo: email, hash_token: hashToken } });
  }

  async markVerificationUsed(id: string): Promise<void> {
    await this.verifRepo.update(id, { usado_en: new Date() });
  }

  async logEmail(data: {
    reserva_id?: string | null;
    plantilla_clave: string;
    destinatario: string;
    asunto?: string | null;
    estado: 'en_cola' | 'enviado' | 'rebotado' | 'fallido';
    proveedor_msg_id?: string | null;
    error?: string | null;
  }): Promise<void> {
    await this.emailLogRepo.save(this.emailLogRepo.create(data));
  }
}