import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminFxService } from './adminfx.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, UsuarioActual } from '../../common/decorators/current-user.decorator';

/**
 * Capa de compatibilidad admin: expone el contrato que consume el frontend
 * (`ApiAdmin` en src/lib/domain/api.ts) sobre los servicios/entidades reales.
 * Pensada para desarrollo; en producción puede migrarse a los endpoints REST
 * canónicos (/reservas, /pagos, /tours...) con el mismo servicio.
 */
@Controller('adminfx')
@Roles('superadmin', 'administrador', 'operador', 'validador', 'guia')
export class AdminFxController {
  constructor(private readonly service: AdminFxService) {}

  // ── dashboard y utilidades ────────────────────────────────────────────

  @Get('dashboard')
  dashboard() {
    return this.service.dashboard();
  }

  @Get('notificaciones')
  notificaciones() {
    return this.service.notificaciones();
  }

  @Post('notificaciones/:id/leer')
  marcarLeida(@Param('id') id: string) {
    return this.service.marcarNotificacionLeida(id);
  }

  @Get('auditoria')
  @Roles('superadmin')
  auditoria(
    @Query('entidad') entidad?: string,
    @Query('usuario_id') usuario_id?: string,
    @Query('accion') accion?: string,
  ) {
    return this.service.auditoria({ entidad, usuario_id, accion });
  }

  // ── reservas ──────────────────────────────────────────────────────────

  @Get('reservas')
  reservas(@Query() q: Record<string, string>) {
    return this.service.reservas(q);
  }

  @Post('reservas')
  @Roles('superadmin', 'administrador', 'operador')
  crearReserva(@Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.crearReserva(body as never, user.id);
  }

  @Get('tablero')
  tablero(@Query('fecha_tour_id') fecha_tour_id?: string) {
    return this.service.tablero(fecha_tour_id);
  }

  @Get('reservas/:id')
  reserva(@Param('id') id: string) {
    return this.service.reservaDetalle(id);
  }

  @Post('reservas/:id/enlace/regenerar')
  @Roles('superadmin', 'administrador', 'operador')
  regenerarEnlace(@Param('id') id: string, @Body() _body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.regenerarEnlace(id, user.id);
  }

  @Post('reservas/:id/enlace/revocar')
  @Roles('superadmin', 'administrador', 'operador')
  revocarEnlace(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.revocarEnlace(id, String(body.motivo ?? ''), user.id);
  }

  @Post('reservas/:id/hold')
  @Roles('superadmin', 'administrador', 'operador')
  extenderHold(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.extenderHold(id, Number(body.horas ?? 24), String(body.motivo ?? ''), user.id);
  }

  @Post('reservas/:id/editar')
  @Roles('superadmin', 'administrador', 'operador')
  editarReserva(@Param('id') id: string, @Body() body: { motivo: string; cambios: Record<string, unknown> }, @CurrentUser() user: UsuarioActual) {
    return this.service.editarReserva(id, body, user.id);
  }

  @Put('reservas/:id/precio')
  @Roles('superadmin', 'administrador', 'operador')
  guardarPrecio(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarPrecio(id, body as never, user.id);
  }

  @Post('reservas/:id/revelar')
  revelar(@Param('id') id: string, @Body() body: { campo: string; pasajero_ref?: string; motivo: string }) {
    return this.service.revelar(id, body);
  }

  @Get('reservas/:id/simular-cancelacion')
  simularCancelacion(@Param('id') id: string) {
    return this.service.simularCancelacion(id);
  }

  @Post('reservas/:id/cancelar')
  @Roles('superadmin', 'administrador', 'operador')
  cancelarReserva(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.cancelarReserva(id, body as never, user.id);
  }

  @Post('reservas/:id/reprogramar')
  @Roles('superadmin', 'administrador', 'operador')
  reprogramar(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.reprogramar(id, body as never, user.id);
  }

  @Post('reservas/:id/reactivar')
  @Roles('superadmin', 'administrador', 'operador')
  reactivar(@Param('id') id: string, @Body() _body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.reactivar(id, user.id);
  }

  /**
   * Confirma la reserva a mano (el titular no reporta el pago): asigna el
   * código y encola la generación del voucher.
   */
  @Post('reservas/:id/confirmar')
  @Roles('superadmin', 'administrador', 'operador', 'validador')
  confirmarReserva(@Param('id') id: string, @Body() body: { motivo?: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.confirmarReserva(id, body, user.id);
  }

  // ── pagos ─────────────────────────────────────────────────────────────

  @Get('pagos')
  pagos(@Query() q: Record<string, string>) {
    return this.service.pagos(q);
  }

  @Get('pagos/:id')
  pago(@Param('id') id: string) {
    return this.service.pagoDetalle(id);
  }

  /** Comprobante de pago (PDF) del abono. Genera el recibo si aún no existe. */
  @Get('pagos/:id/recibo')
  recibo(@Param('id') id: string) {
    return this.service.reciboPago(id);
  }

  @Post('pagos/:id/validar')
  @Roles('superadmin', 'administrador', 'validador')
  validarPago(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.validarPago(id, body as never, user.id);
  }

  @Post('pagos/:id/efectivo')
  @Roles('superadmin', 'administrador', 'operador')
  pagoEfectivo(@Param('id') id: string, @Body() body: { monto: string; referencia?: string; nota?: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.registrarPagoEfectivo(id, body, user.id);
  }

  /**
   * Anota datos de pago desde la reserva (el cliente no reporta nada):
   * el pago nace aprobado, sin cola ni validación.
   */
  @Post('reservas/:id/pagos')
  @Roles('superadmin', 'administrador', 'operador')
  registrarPagoReserva(
    @Param('id') id: string,
    @Body() body: { metodo_clave: string; monto: string; moneda?: string; fecha_pago?: string; referencia?: string; nota?: string },
    @CurrentUser() user: UsuarioActual,
  ) {
    return this.service.registrarPagoReserva(id, body, user.id);
  }

  @Post('pagos/:id/reembolso')
  @Roles('superadmin', 'administrador')
  reembolso(@Param('id') id: string, @Body() body: { monto: string; metodo: string; motivo: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.reembolsar(id, body, user.id);
  }

  // ── tours / fechas / tarifas / formulario ─────────────────────────────

  @Get('tours')
  tours(@Query() q: Record<string, string>) {
    return this.service.tours(q);
  }

  @Post('tours')
  @Roles('superadmin', 'administrador', 'operador')
  crearTour(@Body() body: Record<string, unknown>) {
    return this.service.guardarTour(null, body);
  }

  @Get('tours/:id')
  tour(@Param('id') id: string) {
    return this.service.tourDetalle(id);
  }

  @Put('tours/:id')
  @Roles('superadmin', 'administrador', 'operador')
  actualizarTour(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.guardarTour(id, body);
  }

  @Post('tours/:id/duplicar')
  @Roles('superadmin', 'administrador', 'operador')
  duplicarTour(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.duplicarTour(id, body, user.id);
  }

  @Post('tours/:id/estado')
  @Roles('superadmin', 'administrador')
  estadoTour(@Param('id') id: string, @Body() body: { estado: 'activo' | 'archivado' }, @CurrentUser() user: UsuarioActual) {
    return this.service.cambiarEstadoTour(id, body.estado, user.id);
  }

  // ── documento de tour (el catálogo como contrato) ──────────────────────

  @Get('tours/:id/documento')
  documentoTour(@Param('id') id: string) {
    return this.service.documentoTour(id);
  }

  @Post('tours/documento')
  @Roles('superadmin', 'administrador', 'operador')
  crearDesdeDocumento(@Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarDocumento(null, body, user.id);
  }

  @Put('tours/:id/documento')
  @Roles('superadmin', 'administrador', 'operador')
  guardarDocumento(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarDocumento(id, body, user.id);
  }

  @Post('tours/:id/fechas-masivo')
  @Roles('superadmin', 'administrador', 'operador')
  fechasMasivo(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.fechasMasivo(id, body);
  }

  @Post('tours/:id/formulario/plantilla')
  @Roles('superadmin', 'administrador', 'operador')
  formularioPlantilla(@Param('id') id: string, @CurrentUser() user: UsuarioActual) {
    return this.service.formularioPlantilla(id, user.id);
  }

  @Put('tours/:id/puntos-abordaje')
  @Roles('superadmin', 'administrador', 'operador')
  guardarPuntos(
    @Param('id') id: string,
    @Body() body: { puntos: { clave: string; hora: string; confirmar_hora?: boolean }[] },
  ) {
    return this.service.guardarPuntos(id, body);
  }

  @Get('tours/:id/requisitos')
  requisitosTour(@Param('id') id: string) {
    return this.service.requisitosTour(id);
  }

  @Get('catalogo/documento')
  exportarCatalogo() {
    return this.service.exportarCatalogo();
  }

  @Get('fechas')
  fechasTodas() {
    return this.service.fechasTodas();
  }

  @Get('tours/:tourId/fechas')
  fechas(@Param('tourId') tourId: string) {
    return this.service.fechas(tourId);
  }

  @Post('fechas')
  @Roles('superadmin', 'administrador', 'operador')
  guardarFecha(@Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarFecha(body, user.id);
  }

  @Post('fechas/:id/publicar')
  @Roles('superadmin', 'administrador', 'operador')
  publicarFecha(@Param('id') id: string, @CurrentUser() user: UsuarioActual) {
    return this.service.publicarFecha(id, user.id);
  }

  @Post('fechas/:id/cerrar')
  @Roles('superadmin', 'administrador', 'operador')
  cerrarFecha(@Param('id') id: string, @Body() body: { expirar_pendientes: boolean; motivo?: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.cerrarFecha(id, body, user.id);
  }

  @Post('fechas/:id/cancelar')
  @Roles('superadmin', 'administrador')
  cancelarFecha(@Param('id') id: string, @Body() body: { motivo: string; confirmacion: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.cancelarFecha(id, body, user.id);
  }

  @Get('fechas-cancelacion/:tareaId')
  progresoCancelacion(@Param('tareaId') tareaId: string) {
    return this.service.progresoCancelacion(tareaId);
  }

  @Post('fechas/:id/sobrecupo')
  @Roles('superadmin', 'administrador')
  sobrecupo(@Param('id') id: string, @Body() body: { cupos_extra: number; motivo: string; codigo_totp?: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.autorizarSobrecupo(id, body, user.id);
  }

  @Post('tarifas')
  @Roles('superadmin', 'administrador', 'operador')
  guardarTarifa(@Body() body: Record<string, unknown>) {
    return this.service.guardarTarifa(body);
  }

  @Delete('tarifas/:id')
  @Roles('superadmin', 'administrador', 'operador')
  eliminarTarifa(@Param('id') id: string) {
    return this.service.eliminarTarifa(id);
  }

  @Get('tours/:tourId/formulario')
  formulario(@Param('tourId') tourId: string) {
    return this.service.formulario(tourId);
  }

  @Post('tours/:tourId/formulario')
  @Roles('superadmin', 'administrador', 'operador')
  guardarFormulario(@Param('tourId') tourId: string, @Body() body: { definicion: { campos: Record<string, unknown>[] } }, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarFormulario(tourId, body, user.id);
  }

  @Post('tours/:tourId/formulario/publicar')
  @Roles('superadmin', 'administrador', 'operador')
  publicarFormulario(@Param('tourId') tourId: string, @CurrentUser() user: UsuarioActual) {
    return this.service.publicarFormulario(tourId, user.id);
  }

  // ── salidas ───────────────────────────────────────────────────────────

  @Get('salidas')
  salidas(@Query() q: Record<string, string>) {
    return this.service.salidas(q);
  }

  @Get('salidas/:id')
  salida(@Param('id') id: string) {
    return this.service.salida(id);
  }

  // ── clientes ──────────────────────────────────────────────────────────

  @Get('clientes')
  clientes(@Query() q: Record<string, string>) {
    return this.service.clientes(q);
  }

  @Get('clientes/:id')
  cliente(@Param('id') id: string) {
    return this.service.cliente(id);
  }

  @Post('clientes/:id/nota')
  guardarNotaCliente(@Param('id') id: string, @Body() body: { notas: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarNotaCliente(id, body, user.id);
  }

  // ── reportes ──────────────────────────────────────────────────────────

  @Get('reportes')
  reportes(@Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    return this.service.reportes({ desde: desde ?? '', hasta: hasta ?? '' });
  }

  // ── configuración ─────────────────────────────────────────────────────

  @Get('configuracion')
  configuracion() {
    return this.service.configuracion();
  }

  @Put('configuracion')
  @Roles('superadmin', 'administrador')
  guardarConfiguracion(@Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarConfiguracion(body, user.id);
  }

  @Post('tasas')
  @Roles('superadmin', 'administrador')
  registrarTasa(@Body() body: { valor: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.registrarTasa(body, user.id);
  }

  @Post('metodos-pago')
  @Roles('superadmin', 'administrador')
  guardarMetodoPago(@Body() body: Record<string, unknown>) {
    return this.service.guardarMetodoPago(body);
  }

  @Post('terminos')
  @Roles('superadmin', 'administrador')
  publicarTerminos(@Body() body: { titulo: string; cuerpo: string }, @CurrentUser() user: UsuarioActual) {
    return this.service.publicarTerminos(body, user.id);
  }

  @Post('plantillas')
  @Roles('superadmin', 'administrador')
  guardarPlantilla(@Body() body: Record<string, unknown>) {
    return this.service.guardarPlantilla(body);
  }

  @Post('politicas')
  @Roles('superadmin', 'administrador')
  guardarPolitica(@Body() body: Record<string, unknown>) {
    return this.service.guardarPolitica(body);
  }

  @Post('promos')
  @Roles('superadmin', 'administrador')
  guardarPromo(@Body() body: Record<string, unknown>) {
    return this.service.guardarPromo(body);
  }

  @Post('usuarios')
  @Roles('superadmin')
  guardarUsuario(@Body() body: Record<string, unknown>, @CurrentUser() user: UsuarioActual) {
    return this.service.guardarUsuario(body, user);
  }

  @Post('firma-empresa')
  @Roles('superadmin', 'administrador')
  subirFirmaEmpresa(
    @Body() body: { nombre: string; tamano: number; imagen_base64?: string },
    @CurrentUser() user: UsuarioActual,
  ) {
    return this.service.subirFirmaEmpresa(body, user.id);
  }
}
