export interface DetalleError {
  campo?: string;
  /** Ref del pasajero (`ref_cliente`) cuando el error es de uno en concreto. */
  pasajero_ref?: string;
  codigo: string;
  mensaje: string;
}

/**
 * Error de dominio puro con formato RFC 7807 adaptado (spec 3.1) — sin Nest:
 * `status` viaja como dato para que el borde HTTP lo traduzca 1:1.
 * `codigo` es estable para el front; `mensaje` es apto para mostrar al cliente.
 */
export class DomainError extends Error {
  readonly status: number;
  readonly codigo: string;
  readonly tipo: string;
  readonly detalles?: DetalleError[];
  readonly data?: Record<string, unknown>;

  constructor(
    status: number,
    codigo: string,
    mensaje: string,
    detalles?: DetalleError[],
    tipo?: string,
    data?: Record<string, unknown>,
  ) {
    super(mensaje);
    this.name = 'DomainError';
    this.status = status;
    this.codigo = codigo;
    this.tipo = tipo ?? `https://agencia-viajes.local/errores/${codigo}`;
    this.detalles = detalles;
    this.data = data;
  }

  static noAutenticado(mensaje = 'Debes iniciar sesión') {
    return new DomainError(401, 'NO_AUTENTICADO', mensaje);
  }

  static sinPermiso(permiso?: string) {
    return new DomainError(
      403,
      'SIN_PERMISO',
      permiso ? `No tienes permiso para ${permiso}` : 'No tienes permiso para esta acción',
    );
  }

  static noEncontrado(que = 'Recurso') {
    return new DomainError(404, 'NO_ENCONTRADO', `${que} no encontrado`);
  }

  static validacion(mensaje: string, detalles?: DetalleError[]) {
    return new DomainError(422, 'VALIDACION', mensaje, detalles);
  }

  static transicionInvalida(mensaje: string) {
    return new DomainError(409, 'TRANSICION_INVALIDA', mensaje);
  }

  static versionDesactualizada() {
    return new DomainError(
      409,
      'VERSION_DESACTUALIZADA',
      'El recurso fue modificado por otra sesión. Recarga e intenta de nuevo.',
    );
  }

  /** El alta inicial (onboarding) ya se completó: no se admite otro admin inicial. */
  static setupYaCompletado() {
    return new DomainError(
      409,
      'SETUP_YA_COMPLETADO',
      'La configuración inicial ya fue completada. Entra con tu cuenta de administrador.',
    );
  }

  static demasiadasSolicitudes(
    mensaje = 'Demasiados intentos. Espera un momento antes de volver a intentarlo.',
    retryAfterSegundos?: number,
  ) {
    return new DomainError(
      429,
      'DEMASIADAS_SOLICITUDES',
      mensaje,
      undefined,
      undefined,
      retryAfterSegundos ? { retry_after: retryAfterSegundos } : undefined,
    );
  }

  static enlaceInvalido(whatsapp?: string) {
    return new DomainError(
      404,
      'ENLACE_INVALIDO',
      'Este enlace no es válido o fue revocado',
      undefined,
      undefined,
      whatsapp ? { whatsapp } : undefined,
    );
  }

  static enlaceVencido(whatsapp?: string) {
    return new DomainError(
      410,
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
    return new DomainError(
      410,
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
