import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
import { AuditLog, EmailLog, TODAS_ENTIDADES } from '../../database/entities';
import { AuditoriaService, fechaDeIdUuidV7 } from './auditoria.service';

/**
 * Monitoreo de correos (`correos`): lista `email_log` ordenado por id
 * (UUID v7 = cronológico), con filtros por estado, plantilla,
 * destinatario y reserva.
 */
describe('AuditoriaService · correos', () => {
  let ds: DataSource;
  let service: AuditoriaService;

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  /** UUID v7 con timestamp fijo: primeros 48 bits = ms unix. */
  const idConFecha = (ms: number) => {
    const hex = ms.toString(16).padStart(12, '0');
    return `${hex.slice(0, 8)}-${hex.slice(8)}-7abc-8def-0123456789ab`;
  };

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: TODAS_ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();
    service = new AuditoriaService(repo(AuditLog), repo(EmailLog));
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    await repo(EmailLog).clear();
  });

  async function log(data: Partial<EmailLog>) {
    return repo(EmailLog).save(
      repo(EmailLog).create({
        plantilla_clave: 'otp',
        destinatario: 'ana@example.com',
        asunto: '123456 es tu código',
        estado: 'enviado',
        ...data,
      }),
    );
  }

  it('ordena de más reciente a más antigua y deriva la fecha del UUID v7', async () => {
    const msViejo = Date.now() - 3_600_000;
    await log({ id: idConFecha(msViejo), destinatario: 'viejo@example.com' });
    const msNuevo = Date.now();
    await log({ id: idConFecha(msNuevo), destinatario: 'nuevo@example.com' });

    const lista = await service.correos({});

    assert.equal(lista.length, 2);
    assert.equal(lista[0].destinatario, 'nuevo@example.com');
    assert.equal(lista[1].destinatario, 'viejo@example.com');
    assert.equal(lista[0].fecha, new Date(msNuevo).toISOString());
    assert.equal(lista[1].fecha, new Date(msViejo).toISOString());
  });

  it('filtra por estado, plantilla, destinatario y reserva', async () => {
    const reservaId = '018f3a2b-1111-7abc-8def-0123456789ab';
    await log({ estado: 'enviado', plantilla_clave: 'otp', destinatario: 'uno@x.com' });
    await log({
      estado: 'fallido',
      plantilla_clave: 'voucher',
      destinatario: 'dos@y.com',
      reserva_id: reservaId,
      error: 'Resend 500',
    });

    const porEstado = await service.correos({ estado: 'fallido' });
    assert.equal(porEstado.length, 1);
    assert.equal(porEstado[0].estado, 'fallido');
    assert.equal(porEstado[0].error, 'Resend 500');
    assert.equal(porEstado[0].reserva_id, reservaId);

    const porPlantilla = await service.correos({ plantilla: 'voucher' });
    assert.equal(porPlantilla.length, 1);
    assert.equal(porPlantilla[0].plantilla, 'voucher');

    const porDest = await service.correos({ destinatario: 'uno' });
    assert.equal(porDest.length, 1);
    assert.equal(porDest[0].destinatario, 'uno@x.com');

    const porReserva = await service.correos({ reserva_id: reservaId });
    assert.equal(porReserva.length, 1);

    assert.deepEqual(await service.correos({ estado: 'en_cola' }), []);
  });

  it('fechaDeIdUuidV7 decodifica los primeros 48 bits como ms unix', () => {
    const ms = Date.parse('2025-07-15T10:00:00.000Z');
    const id = idConFecha(ms);
    assert.equal(fechaDeIdUuidV7(id), new Date(ms).toISOString());
  });
});
