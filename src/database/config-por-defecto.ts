/** Claves de configuración con valor por defecto (spec 5.4). Seeded por database/seed.ts. */
export const CONFIG_POR_DEFECTO: Record<string, unknown> = {
  zona_horaria: 'America/Caracas',
  enlace_vigencia_h: 72,
  inactividad_registro_h: 72,
  hold_horas: 24,
  abono_minimo_pct: 50,
  max_pasajeros_reserva: 10,
  corte_venta_horas_default: 12,
  tolerancia_monto_pct: 1.0,
  segregacion_funciones: true,
  retencion_dias_post_salida: 180,
  recordatorio_horas_antes: 48,
  alerta_cupo_pct: [80, 100],
  whatsapp_agencia: null,
  agencia_nombre: 'Escapate Tours',
  agencia_email: 'hola@escapetour.app',
  agencia_direccion: 'Caracas, Venezuela',
  permite_sobreventa: false,
  Requires_autorizacion_menores: true,
  documento_menores: 'opcional',
  minutos_inactividad: 30,
  tour_activo_default: '',
  firma_empresa_archivo_id: null,
  aviso_privacidad: { texto: '', version: '1.0' },
  captcha_activo: true,
  /**
   * Selección de comida en los formularios. `true` la oculta en el formulario
   * público (sin borrar los campos); se reactiva con un cambio de este flag.
   */
  comidas_deshabilitadas: true,
  /**
   * Reporte de pago desde el formulario del cliente. `false` oculta el paso
   * de pago del cliente: la agencia anota los datos del pago desde la reserva.
   * No se borra el flujo: basta volver a `true` para reactivarlo.
   */
  reporte_pago_cliente: false,
};
