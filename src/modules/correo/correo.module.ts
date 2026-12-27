import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailOtpService } from './otp.service';
import { EmailOtpStore } from './otp.store';
import { EmailOtp } from '../../database/entities/correo.entities';
import { EmailVerificacion } from '../../database/entities/correo.entities';
import { EmailLog } from '../../database/entities';
import { CORREO_PORT } from './application/ports';
import { ResendCorreoAdapter } from './infrastructure/resend-correo.adapter';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([EmailOtp, EmailVerificacion, EmailLog]),
  ],
  // Enlace puerto → adaptador
  providers: [EmailOtpStore, EmailOtpService, { provide: CORREO_PORT, useClass: ResendCorreoAdapter }],
  exports: [EmailOtpService, EmailOtpStore],
})
export class CorreoModule {}