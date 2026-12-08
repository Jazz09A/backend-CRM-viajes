import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailOtpService } from './otp.service';
import { EmailOtpStore } from './otp.store';
import { EmailOtp } from '../../database/entities/correo.entities';
import { EmailVerificacion } from '../../database/entities/correo.entities';
import { EmailLog } from '../../database/entities';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([EmailOtp, EmailVerificacion, EmailLog]),
  ],
  providers: [EmailOtpStore, EmailOtpService],
  exports: [EmailOtpService, EmailOtpStore],
})
export class CorreoModule {}