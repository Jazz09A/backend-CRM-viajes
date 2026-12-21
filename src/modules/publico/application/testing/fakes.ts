import type { Cliente } from '../../../../database/entities';
import type { ArchivoGateway, ClienteGateway, CorreoEstado, VoucherGateway } from '../ports';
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
