import 'reflect-metadata';
import * as crypto from 'crypto';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ENV, assertCriticalSecrets } from './common/config/env';
import { ApiExceptionFilter } from './common/filters/http-exception.filter';
import { ApiResponseInterceptor } from './common/interceptors/response.interceptor';

export async function createConfiguredApp() {
  assertCriticalSecrets();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  // Reverse proxy awareness & body size protection against DoS payloads
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { extended: false, limit: '1mb' });

  app.use(
    helmet({
      frameguard: { action: 'deny' },
      noSniff: true,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use((req: Request & { requestId?: string }, res: Response, next: NextFunction) => {
    const id = `req_${crypto.randomBytes(8).toString('hex')}`;
    req.requestId = id;
    res.setHeader('X-Request-Id', id);
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.enableCors({
    origin: ENV.WEB_ORIGIN.split(',').map((s) => s.trim()),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Device-Signal',
      'X-QashFlow-Signature',
    ],
  });

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new ApiResponseInterceptor());
  app.enableShutdownHooks();

  return app;
}

if (require.main === module) {
  createConfiguredApp()
    .then(async (app) => {
      await app.listen(ENV.API_PORT, '0.0.0.0');
      console.log(`QashFlow V2 API listening on http://0.0.0.0:${ENV.API_PORT}/api/v1`);
    })
    .catch((err) => {
      console.error('Failed to bootstrap API:', err);
      process.exit(1);
    });
}
