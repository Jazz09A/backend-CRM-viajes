import { HttpException, HttpStatus } from '@nestjs/common';

export interface DetalleError {
  campo?: string;
  /** Ref del pasajero (`ref_cliente`) cuando el error es de uno en concreto. */
  pasajero_ref?: string;
  codigo: string;
  mensaje: string;
}

/**
 * Error de dominio con formato RFC 7807 adaptado (spec sección 3.1).
 * `codigo` es estable para el front; `mensaje` es apto para mostrar al cliente.
 */
export class ApiError extends HttpException {
  readonly codigo: string;
  readonly tipo: string;
  readonly detalles?: DetalleError[];
  readonly data?: Record<string, unknown>;

  constructor(
    httpStatus: HttpStatus,
    codigo: string,
    mensaje: string,
    detalles?: DetalleError[],
    tipo?: string,
    data?: Record<string, unknown>,
  ) {
    super(
      {
        tipo: tipo ?? `https://agencia-viajes.local/errores/${codigo}`,
        codigo,
        mensaje,
        ...(detalles?.length ? { detalles } : {}),
        ...(data ? { data } : {}),
      },
      httpStatus,
    );
    this.codigo = codigo;
    this.tipo = tipo ?? `https://agencia-viajes.local/errores/${codigo}`;
    this.detalles = detalles;
    this.data = data;
  }

  static noAutenticado(mensaje = 'Debes iniciar sesión') {
    return new ApiError(HttpStatus.UNAUTHORIZED, 'NO_AUTENTICADO', mensaje);
  }

  static sinPermiso(permiso?: string) {
    return new ApiError(
      HttpStatus.FORBIDDEN,
      'SIN_PERMISO',
      permiso ? `No tienes permiso para ${permiso}` : 'No tienes permiso para esta acción',
    );
  }

  static noEncontrado(que = 'Recurso') {
    return new ApiError(HttpStatus.NOT_FOUND, 'NO_ENCONTRADO', `${que} no encontrado`);
  }

  static validacion(mensaje: string, detalles?: DetalleError[]) {
    return new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDACION', mensaje, detalles);
  }

  static transicionInvalida(mensaje: string) {
    return new ApiError(HttpStatus.CONFLICT, 'TRANSICION_INVALIDA', mensaje);
  }

  static versionDesactualizada() {
    return new ApiError(
      HttpStatus.CONFLICT,
      'VERSION_DESACTUALIZADA',
      'El recurso fue modificado por otra sesión. Recarga e intenta de nuevo.',
    );
  }

  /** El alta inicial (onboarding) ya se completó: no se admite otro admin inicial. */
  static setupYaCompletado() {
    return new ApiError(
      HttpStatus.CONFLICT,
      'SETUP_YA_COMPLETADO',
      'La configuración inicial ya fue completada. Entra con tu cuenta de administrador.',
    );
  }

  static demasiadasSolicitudes(
    mensaje = 'Demasiados intentos. Espera un momento antes de volver a intentarlo.',
    retryAfterSegundos?: number,
  ) {
    return new ApiError(
      HttpStatus.TOO_MANY_REQUESTS,
      'DEMASIADAS_SOLICITUDES',
      mensaje,
      undefined,
      undefined,
      retryAfterSegundos ? { retry_after: retryAfterSegundos } : undefined,
    );
  }

  static enlaceInvalido(whatsapp?: string) {
    return new ApiError(
      HttpStatus.NOT_FOUND,
      'ENLACE_INVALIDO',
      'Este enlace no es válido o fue revocado',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }

  static enlaceVencido(whatsapp?: string) {
    return new ApiError(
      HttpStatus.GONE,
      'ENLACE_VENCIDO',
      whatsapp
        ? `Este enlace venció. Contacta a la agencia por WhatsApp: ${whatsapp}`
        : 'Este enlace venció. Contacta a la agencia para obtener uno nuevo.',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }

  /**
   * La reserva venció por inactividad, pero el enlace sigue siendo válido.
   * Se distingue de `ENLACE_VENCIDO` para que el cliente vea el estado real.
   */
  static reservaExpirada(whatsapp?: string) {
    return new ApiError(
      HttpStatus.GONE,
      'RESERVA_EXPIRADA',
      whatsapp
        ? `El tiempo para completar esta reserva terminó. Escríbenos por WhatsApp: ${whatsapp}`
        : 'El tiempo para completar esta reserva terminó. Escríbenos para ayudarte.',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }
}
