import 'reflect-metadata';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyMultipart from '@fastify/multipart';
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import { AppModule } from '../../src/app.module';
import { ProblemDetailsFilter } from '../../src/common/filters/problem-details.filter';
import { RequestIdInterceptor } from '../../src/common/interceptors/request-id.interceptor';
import { LogsService } from '../../src/modules/auditoria/logs.service';

// Levanta la app completa sobre SQLite en memoria y expone fastify.inject
// para tests de contrato HTTP. Replica el cableado de main.ts (sin listen,
// sin CORS ni métricas — no alteran respuestas).
//
// Estos tests corren con `pnpm test:contrato` (ts-node), NO con `pnpm test`
// (tsx): tsx no emite `emitDecoratorMetadata` y la DI de Nest falla.

export interface Respuesta {
  statusCode: number;
  body: string;
  json: () => Record<string, unknown>;
}

export interface ContratoApp {
  app: NestFastifyApplication;
  ds: DataSource;
  adminToken: string;
  signToken: (roles: string[]) => Promise<string>;
  call: (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    opts?: { token?: string; enlaceToken?: string; body?: unknown },
  ) => Promise<Respuesta>;
}

export async function bootContratoApp(): Promise<ContratoApp> {
  // prom-client registra métricas en un registry global por proceso: al bootear
  // una segunda app hay que limpiarlo o MetricsService lanza "already registered".
  const { register } = await import('prom-client');
  register.clear();

  const storageDir = mkdtempSync(join(tmpdir(), 'ca-storage-'));
  Object.assign(process.env, {
    DB_DRIVER: 'sqlite',
    DB_SQLITE_PATH: ':memory:',
    JWT_SECRET: 'contrato-secret',
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: storageDir,
    CORREO_HABILITADO: 'true',
    OTP_DEV_ECHO: 'true',
    METRICS_ENABLED: 'false',
    NODE_ENV: 'test',
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: false, trustProxy: true, bodyLimit: 8 * 1024 * 1024 }),
  );
  await app.register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024 } });
  app.setGlobalPrefix('api/v1', { exclude: ['metrics'] });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new ProblemDetailsFilter(app.get(LogsService)));
  app.useGlobalInterceptors(new RequestIdInterceptor());
  app.enableShutdownHooks();
  await app.init();

  const fastify = app.getHttpAdapter().getInstance();
  const jwt = app.get(JwtService);
  const signToken = (roles: string[]) =>
    jwt.signAsync({ sub: uuidv7(), correo: `${roles.join('-')}@contrato.test`, roles });
  const adminToken = await signToken(['operador']);

  const call: ContratoApp['call'] = async (method, url, opts = {}) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.enlaceToken) headers['x-enlace-token'] = opts.enlaceToken;
    const res = await fastify.inject({ method, url, headers, payload: opts.body as never });
    return { statusCode: res.statusCode, body: res.body, json: () => res.json() as Record<string, unknown> };
  };

  return { app, ds: app.get(DataSource), adminToken, signToken, call };
}
