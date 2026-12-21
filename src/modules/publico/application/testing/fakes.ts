import type { Cliente, MetodoPago, Pago } from '../../../../database/entities';
import type { ArchivoGateway, ClienteGateway, CorreoEstado, PagoGateway, VoucherGateway } from '../ports';
import type { ContextoFlujo, ContextoGateway, IdempotenciaGateway } from '../contexto';

export class ClienteFake implements ClienteGateway {
  clientes: Cliente[] = [];
  private seq = 0;

  buscarPorDocIdx(docIdx: string) {
    return Promise.resolve(this.clientes.find((c) => c.doc_idx === docIdx) ?? null);
  }
  crear(datos: Partial<Cliente>) {
    return { ...datos } as Cliente;
  }
  guardar(cliente: Cliente) {
    if (!cliente.id) cliente.id = `cli-${++this.seq}`;
    const i = this.clientes.findIndex((c) => c.id === cliente.id);
    if (i >= 0) this.clientes[i] = cliente;
    else this.clientes.push(cliente);
    return Promise.resolve(cliente);
  }
}

export class ArchivoFake implements ArchivoGateway {
  subidas: { nombre: string; mime: string; proposito: string; reservaId: string }[] = [];
  shas = new Map<string, string>();
  private seq = 0;

  sha256De(archivoId: string) {
    return Promise.resolve(this.shas.get(archivoId) ?? null);
  }
  subir(_buffer: Buffer, nombre: string, mime: string, proposito: string, reservaId: string) {
    this.subidas.push({ nombre, mime, proposito, reservaId });
    return Promise.resolve(`arc-${++this.seq}`);
  }
}

export class CorreoEstadoFake implements CorreoEstado {
  constructor(public habilitado = false) {}
}

export class ContextoFake implements ContextoGateway {
  ctx!: ContextoFlujo;
  cargar() {
    return Promise.resolve(this.ctx);
  }
}

export class VoucherFake implements VoucherGateway {
  procesadas: string[] = [];
  procesarPendienteEnSegundoPlano(reservaId: string) {
    this.procesadas.push(reservaId);
    return Promise.resolve();
  }
}

export class PagoFake implements PagoGateway {
  metodos: MetodoPago[] = [];
  pagos: Pago[] = [];
  recalculadas: string[] = [];
  comprobantes: string[] = [];
  fallarComprobante = false;
  private seq = 0;

  buscarMetodoActivo(clave: string) {
    return Promise.resolve(this.metodos.find((m) => m.clave === clave && m.activo) ?? null);
  }
  buscarPagoDuplicado(metodoClave: string, referenciaNorm: string, excluirReservaId: string) {
    const claves = new Set(this.metodos.filter((m) => m.clave === metodoClave).map((m) => m.id));
    return Promise.resolve(
      this.pagos.find(
        (p) => claves.has(p.metodo_id) && p.referencia_norm === referenciaNorm && p.reserva_id !== excluirReservaId && p.estado !== 'anulado',
      ) ?? null,
    );
  }
  crearPago(datos: Partial<Pago>) {
    const pago = { id: `pago-${++this.seq}`, ...datos } as Pago;
    this.pagos.push(pago);
    return Promise.resolve(pago);
  }
  recalcularEstadoPago(reservaId: string) {
    this.recalculadas.push(reservaId);
    return Promise.resolve();
  }
  generarComprobanteEnSegundoPlano(pagoId: string) {
    if (this.fallarComprobante) return Promise.reject(new Error('pdf caído'));
    this.comprobantes.push(pagoId);
    return Promise.resolve();
  }
}

export class IdempotenciaFake implements IdempotenciaGateway {
  store = new Map<string, Record<string, unknown>>();
  respuesta(claveAmbito: string) {
    return Promise.resolve(this.store.get(claveAmbito) ?? null);
  }
  guardar(claveAmbito: string, _reservaId: string, _endpoint: string, respuesta: Record<string, unknown>) {
    if (!this.store.has(claveAmbito)) this.store.set(claveAmbito, respuesta);
    return Promise.resolve();
  }
}
