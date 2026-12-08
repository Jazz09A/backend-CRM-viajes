import { Injectable } from '@nestjs/common';
import { LimiteIntentosGuard } from '../../common/guards/limite-intentos.guard';

/**
 * Límite por IP para los endpoints de OTP.
 *
 * El límite fino (60 s de cooldown y 5 solicitudes/hora) vive en el servicio,
 * por correo. Este guard es la primera barrera contra ráfagas por IP.
 */
@Injectable()
export class OtpLimiteGuard extends LimiteIntentosGuard {
  constructor() {
    super(30, 15 * 60 * 1000); // 30 solicitudes por IP cada 15 minutos
  }
}