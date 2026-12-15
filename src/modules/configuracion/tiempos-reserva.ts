import { DomainError } from '../../common/errors';

/**
 * Límites de los tiempos que el panel puede configurar.
 *
 * La reserva tiene dos ventanas:
 * - `minutos_inactividad`: mientras el cliente llena el formulario. Cada paso
 *   guardado la renueva.
 * - `hold_horas`: después de confirmar el resumen, mientras firma.
 *
 * El enlace (`enlace_vigencia_horas`) debe durar más que ambas para que el
 * cliente pueda volver a abrirlo aunque la reserva ya haya expirado.
 */
export const MINUTOS_INACTIVIDAD_MIN = 5;
export const MINUTOS_INACTIVIDAD_MAX = 1440; // 24 h
export const HOLD_HORAS_MIN = 1;
export const HOLD_HORAS_MAX = 72;
export const ENLACE_VIGENCIA_MIN = 2;
export const ENLACE_VIGENCIA_MAX = 720; // 30 días

export interface TiemposReserva {
  minutos_inactividad: number;
  hold_horas: number;
  enlace_vigencia_horas: number;
}

/** Convierte un valor de configuración a entero, o `null` si no es válido. */
export function leerEnteroConfig(valor: unknown): number | null {
  if (typeof valor === 'number') {
    return Number.isInteger(valor) ? valor : null;
  }
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const n = Number(valor.trim());
  return Number.isInteger(n) ? n : null;
}

/** Normaliza un teléfono a `+<dígitos>` y valida una longitud razonable. */
export function normalizarWhatsapp(valor: unknown): string {
  const crudo = typeof valor === 'string' ? valor : String(valor ?? '');
  const digitos = crudo.replace(/[^\d]/g, '');
  if (digitos.length < 8 || digitos.length > 15) {
    throw DomainError.validacion('El WhatsApp debe incluir el código de país y entre 8 y 15 dígitos.', [
      {
        campo: 'agencia_whatsapp',
        codigo: 'VALIDACION',
        mensaje: 'Escribe el número con código de país, por ejemplo +58 414 1234567.',
      },
    ]);
  }
  return `+${digitos}`;
}

/**
 * Valida el conjunto de tiempos antes de guardarlo. Se valida el prospecto
 * completo (valores actuales + cambios) para que no queden combinaciones
 * incoherentes aunque se guarde una sola clave.
 */
export function validarTiemposReserva(t: TiemposReserva): void {
  const detalle = (campo: string, mensaje: string) => [
    { campo, codigo: 'VALIDACION', mensaje },
  ];

  if (
    !Number.isInteger(t.minutos_inactividad) ||
    t.minutos_inactividad < MINUTOS_INACTIVIDAD_MIN ||
    t.minutos_inactividad > MINUTOS_INACTIVIDAD_MAX
  ) {
    throw DomainError.validacion(
      `El tiempo para completar el formulario debe estar entre ${MINUTOS_INACTIVIDAD_MIN} y ${MINUTOS_INACTIVIDAD_MAX} minutos.`,
      detalle(
        'minutos_inactividad',
        `Usa un número entero entre ${MINUTOS_INACTIVIDAD_MIN} y ${MINUTOS_INACTIVIDAD_MAX} minutos.`,
      ),
    );
  }

  if (
    !Number.isInteger(t.hold_horas) ||
    t.hold_horas < HOLD_HORAS_MIN ||
    t.hold_horas > HOLD_HORAS_MAX
  ) {
    throw DomainError.validacion(
      `El hold después de confirmar debe estar entre ${HOLD_HORAS_MIN} y ${HOLD_HORAS_MAX} horas.`,
      detalle(
        'hold_horas',
        `Usa un número entero entre ${HOLD_HORAS_MIN} y ${HOLD_HORAS_MAX} horas.`,
      ),
    );
  }

  if (
    !Number.isInteger(t.enlace_vigencia_horas) ||
    t.enlace_vigencia_horas < ENLACE_VIGENCIA_MIN ||
    t.enlace_vigencia_horas > ENLACE_VIGENCIA_MAX
  ) {
    throw DomainError.validacion(
      `La vigencia del enlace debe estar entre ${ENLACE_VIGENCIA_MIN} y ${ENLACE_VIGENCIA_MAX} horas.`,
      detalle(
        'enlace_vigencia_horas',
        `Usa un número entero entre ${ENLACE_VIGENCIA_MIN} y ${ENLACE_VIGENCIA_MAX} horas.`,
      ),
    );
  }

  if (t.enlace_vigencia_horas <= t.hold_horas) {
    throw DomainError.validacion(
      'La vigencia del enlace debe ser mayor que el hold de la reserva.',
      detalle(
        'enlace_vigencia_horas',
        'El enlace debe seguir disponible después de que venza la reserva.',
      ),
    );
  }

  if (t.enlace_vigencia_horas * 60 <= t.minutos_inactividad) {
    throw DomainError.validacion(
      'La vigencia del enlace debe ser mayor que el tiempo para completar el formulario.',
      detalle(
        'enlace_vigencia_horas',
        'El enlace debe durar más que la ventana de inactividad del registro.',
      ),
    );
  }
}
