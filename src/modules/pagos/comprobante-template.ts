/**
 * Template HTML del **comprobante de pago** (recibo de un abono).
 *
 * Se genera un comprobante por cada pago registrado: parcial mientras quede
 * saldo, total cuando la reserva queda liquidada y de acuse cuando el cliente
 * reporta el pago desde su enlace (queda pendiente de confirmación).
 *
 * Reutiliza la estética del voucher (azul corporativo, tipografía sans-serif)
 * para que ambos documentos se vean como parte de la misma papelería.
 */

export type EstadoComprobante = 'abono' | 'final' | 'acuse';

export interface ComprobanteData {
  agencia: {
    nombre: string;
    telefono: string;
    ubicacion: string;
    rif: string;
  };
  /** Data URL del logo de la empresa ('' si no está configurado). */
  logoDataUrl: string;
  /** Data URL de la firma de la empresa ('' si no está configurada). */
  firmaEmpresaDataUrl: string;
  /** Código legible del recibo (p. ej. `REC-VJ-2026-00012-02`). */
  numero: string;
  /** `true` cuando el pago lo reportó el cliente y aún no está aprobado. */
  estado: EstadoComprobante;
  /** Fecha del movimiento (ISO → dd/mm/aaaa la formatea el servicio). */
  emitidoEn: string;
  reservaCodigo: string;
  titular: string;
  tourNombre: string;
  fechaSalida: string;
  horaSalida: string;
  fechaPago: string;
  metodo: string;
  referencia: string;
  nota: string;
  moneda: string;
  /** Monto tal como se cobró, en su moneda. */
  monto: string;
  /** Tasa aplicada cuando el pago fue en bolívares. */
  tasa: string | null;
  /** Monto convertido a USD. */
  montoUsd: string;
  /** Número de abono dentro de la reserva (1 = primer pago). */
  abonoNumero: number;
  totalUsd: string;
  pagadoUsd: string;
  saldoUsd: string;
}

const ETIQUETA_ESTADO: Record<EstadoComprobante, string> = {
  abono: 'Abono parcial',
  final: 'Pago total',
  acuse: 'Acuse de recibo · pendiente de confirmar',
};

const MENSAJE_ESTADO: Record<EstadoComprobante, string> = {
  abono: 'Este comprobante acredita un abono parcial. La reserva queda abierta hasta completar el total.',
  final: 'Con este pago la reserva queda liquidada. No se aceptan abonos adicionales.',
  acuse: 'El cliente reportó este pago. La agencia lo confirmará al verificar el movimiento.',
};

const escapar = (valor: unknown): string =>
  String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function generarHtmlComprobante(datos: ComprobanteData): string {
  const fila = (etiqueta: string, valor: string): string =>
    valor.trim()
      ? `<div class="fila"><span class="etiqueta">${escapar(etiqueta)}</span><span class="valor">${escapar(valor)}</span></div>`
      : '';

  const tasaHtml =
    datos.tasa && datos.moneda === 'VES'
      ? fila('Tasa aplicada', `Bs ${datos.tasa} por USD`)
      : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>${escapar(datos.numero)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
    color: #1f2937;
    font-size: 12px;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .hoja { padding: 4px 6px 0; }
  .cabecera {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 3px solid #1e3a8a;
    padding-bottom: 14px;
    margin-bottom: 18px;
  }
  .marca { display: flex; align-items: center; gap: 12px; }
  .marca .logo { height: 48px; width: auto; display: block; }
  .marca-texto { display: flex; flex-direction: column; gap: 2px; }
  .marca-nombre { font-size: 22px; font-weight: 800; color: #1e3a8a; letter-spacing: -0.02em; }
  .marca-datos { font-size: 10px; color: #6b7280; line-height: 1.5; }
  .documento { text-align: right; }
  .documento-titulo {
    font-size: 13px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #111827;
  }
  .documento-numero { font-size: 11px; color: #374151; margin-top: 4px; font-weight: 600; }
  .badge {
    display: inline-block;
    margin-top: 8px;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .badge-abono { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
  .badge-final { background: #ecfdf5; color: #15803d; border: 1px solid #bbf7d0; }
  .badge-acuse { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
  .seccion { margin-bottom: 18px; }
  .seccion-titulo {
    font-size: 10px;
    font-weight: 800;
    color: #1e3a8a;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    border-bottom: 1px solid #e5e7eb;
    padding-bottom: 5px;
    margin-bottom: 10px;
  }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; }
  .fila { display: flex; justify-content: space-between; gap: 14px; padding: 4px 0; }
  .etiqueta { color: #6b7280; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; }
  .valor { font-weight: 600; text-align: right; }
  .caja-monto {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border: 1px solid #dbeafe;
    background: #f8fbff;
    border-radius: 10px;
    padding: 14px 18px;
  }
  .caja-monto .etiqueta { font-size: 10px; }
  .caja-monto .monto { font-size: 24px; font-weight: 800; color: #1e3a8a; }
  .caja-monto .equiv { font-size: 11px; color: #4b5563; }
  .resumen { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 14px; }
  .resumen-item {
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    padding: 10px 12px;
  }
  .resumen-item .etiqueta { display: block; margin-bottom: 4px; }
  .resumen-item .valor { display: block; text-align: left; font-size: 15px; }
  .resumen-item.destacado { border-color: #fcd34d; background: #fffbeb; }
  .nota { font-size: 11px; color: #4b5563; line-height: 1.45; }
  .aviso {
    margin-top: 18px;
    padding: 10px 14px;
    border-radius: 8px;
    background: #f3f4f6;
    font-size: 11px;
    color: #374151;
    line-height: 1.5;
  }
  .firma {
    margin-top: 22px;
    display: flex;
    justify-content: flex-end;
  }
  .firma-bloque { width: 240px; text-align: center; }
  .firma-caja {
    height: 62px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }
  .firma-caja img { max-height: 60px; max-width: 220px; object-fit: contain; }
  .firma-linea { border-top: 1px solid #9ca3af; margin-top: 4px; }
  .firma-rol {
    margin-top: 5px;
    font-size: 9px;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .firma-nombre { font-size: 11px; font-weight: 700; color: #1f2937; margin-top: 2px; }
  .firma-fecha { font-size: 9px; color: #9ca3af; margin-top: 2px; }
  .pie {
    margin-top: 26px;
    padding-top: 10px;
    border-top: 1px solid #e5e7eb;
    font-size: 9px;
    color: #9ca3af;
    text-align: center;
    line-height: 1.6;
  }
</style>
</head>
<body>
  <div class="hoja">
    <header class="cabecera">
      <div class="marca">
        ${datos.logoDataUrl ? `<img class="logo" src="${datos.logoDataUrl}" alt="${escapar(datos.agencia.nombre)}" />` : ''}
        <div class="marca-texto">
          <span class="marca-nombre">${escapar(datos.agencia.nombre)}</span>
          <span class="marca-datos">
            ${escapar(datos.agencia.ubicacion)}<br />
            ${escapar(datos.agencia.telefono)} · RIF ${escapar(datos.agencia.rif)}
          </span>
        </div>
      </div>
      <div class="documento">
        <div class="documento-titulo">Comprobante de pago</div>
        <div class="documento-numero">${escapar(datos.numero)}</div>
        <span class="badge badge-${datos.estado}">${escapar(ETIQUETA_ESTADO[datos.estado])}</span>
      </div>
    </header>

    <section class="seccion">
      <div class="seccion-titulo">Reserva</div>
      <div class="grid">
        ${fila('Código de reserva', datos.reservaCodigo)}
        ${fila('Titular', datos.titular)}
        ${fila('Tour', datos.tourNombre)}
        ${fila('Fecha de salida', datos.fechaSalida)}
        ${datos.horaSalida ? fila('Hora de salida', datos.horaSalida) : ''}
        ${fila('Abono', `N.º ${datos.abonoNumero}`)}
      </div>
    </section>

    <section class="seccion">
      <div class="seccion-titulo">Pago</div>
      <div class="caja-monto">
        <span class="etiqueta">Monto recibido</span>
        <div>
          <div class="monto">${escapar(datos.moneda)} ${escapar(datos.monto)}</div>
          ${datos.moneda === 'USD' ? '' : `<div class="equiv">Equivale a USD ${escapar(datos.montoUsd)}</div>`}
        </div>
      </div>
      <div class="grid" style="margin-top: 12px;">
        ${fila('Fecha del pago', datos.fechaPago)}
        ${fila('Método', datos.metodo)}
        ${fila('Referencia', datos.referencia)}
        ${tasaHtml}
        ${fila('Registrado', datos.emitidoEn)}
      </div>
      ${datos.nota ? `<p class="nota" style="margin-top: 10px;"><strong>Nota:</strong> ${escapar(datos.nota)}</p>` : ''}
    </section>

    <section class="seccion">
      <div class="seccion-titulo">Estado de la reserva</div>
      <div class="resumen">
        <div class="resumen-item">
          <span class="etiqueta">Total</span>
          <span class="valor">USD ${escapar(datos.totalUsd)}</span>
        </div>
        <div class="resumen-item">
          <span class="etiqueta">Pagado</span>
          <span class="valor">USD ${escapar(datos.pagadoUsd)}</span>
        </div>
        <div class="resumen-item${Number(datos.saldoUsd) > 0.005 ? ' destacado' : ''}">
          <span class="etiqueta">Saldo pendiente</span>
          <span class="valor">USD ${escapar(datos.saldoUsd)}</span>
        </div>
      </div>
      <div class="aviso">${escapar(MENSAJE_ESTADO[datos.estado])}</div>
    </section>

    <section class="firma">
      <div class="firma-bloque">
        <div class="firma-caja">
          ${datos.firmaEmpresaDataUrl ? `<img src="${datos.firmaEmpresaDataUrl}" alt="Firma de la empresa" />` : ''}
        </div>
        <div class="firma-linea"></div>
        <div class="firma-rol">Por la empresa</div>
        <div class="firma-nombre">${escapar(datos.agencia.nombre)}</div>
        <div class="firma-fecha">Emitido: ${escapar(datos.emitidoEn)}</div>
      </div>
    </section>

    <footer class="pie">
      Documento generado automáticamente por ${escapar(datos.agencia.nombre)}.<br />
      Conserve este comprobante como constancia del pago.
    </footer>
  </div>
</body>
</html>`;
}
