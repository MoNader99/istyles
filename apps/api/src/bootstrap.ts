import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { env } from './config/env.js';

export async function createApp(): Promise<INestApplication> {
  env(); // fail fast on bad config
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.useBodyParser('json', { limit: '100kb' });
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  // The mannequin viewer (a three.js page) and its CC0 body meshes, for the app's WebView. Public: no user data in them;
  // the app sends the user's pieces to the page itself. Revalidated in development so a rebuilt viewer shows at once.
  const mannequin = resolve(env().MANNEQUIN_DIR);
  if (existsSync(mannequin)) {
    app.useStaticAssets(mannequin, { prefix: '/mannequin/', index: false, dotfiles: 'deny', maxAge: env().NODE_ENV === 'production' ? '1h' : 0 });
  }
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  app.enableShutdownHooks();
  if (env().NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('I Styles API').setVersion('0.1.0').addBearerAuth().build(),
    );
    SwaggerModule.setup('docs', app, doc);
  }
  return app;
}
