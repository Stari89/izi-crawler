import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { configureCors } from './config/cors.js';
import type { Env } from './config/env.schema.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  configureCors(app, config.get('CORS_ORIGINS', { infer: true }));
  await app.listen(config.get('PORT', { infer: true }), '0.0.0.0');
}
await bootstrap();
