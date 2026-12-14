/** Puerto de tiempo: la hora actual la decide la infraestructura, no el dominio. */
export interface Reloj {
  ahora(): Date;
}

export class SystemClock implements Reloj {
  ahora(): Date {
    return new Date();
  }
}

/** Reloj determinista para tests: `avanzar`/`fijar` mueven la aguja sin tocar el sistema. */
export class RelojFijo implements Reloj {
  constructor(private fija: Date) {}
  ahora(): Date {
    return new Date(this.fija.getTime());
  }
  avanzar(ms: number): void {
    this.fija = new Date(this.fija.getTime() + ms);
  }
  fijar(fecha: Date): void {
    this.fija = new Date(fecha.getTime());
  }
}

export const RELOJ = 'RELOJ';
