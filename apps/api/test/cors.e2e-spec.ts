import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Env } from '../src/config/env.schema.js';

// ConfigModule.forRoot() reads process.env when app.module is first evaluated,
// so re-import the module graph after changing the environment.
async function boot(): Promise<INestApplication> {
  vi.resetModules();
  const { AppModule } = await import('../src/app.module.js');
  const { configureCors } = await import('../src/config/cors.js');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  configureCors(app, config.get('CORS_ORIGINS', { infer: true }));
  await app.init();
  return app;
}

describe('CORS', () => {
  let app: INestApplication | undefined;
  const original = process.env.CORS_ORIGINS;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (original === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = original;
  });

  describe('with CORS_ORIGINS=http://localhost:8098', () => {
    beforeEach(async () => {
      process.env.CORS_ORIGINS = 'http://localhost:8098';
      app = await boot();
    });

    it('answers an allowed origin without credentials', async () => {
      const res = await request(app!.getHttpServer())
        .get('/health')
        .set('Origin', 'http://localhost:8098');
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8098');
      expect(res.headers['access-control-allow-credentials']).not.toBe('true');
    });

    it('answers a preflight from an allowed origin', async () => {
      const res = await request(app!.getHttpServer())
        .options('/health')
        .set('Origin', 'http://localhost:8098')
        .set('Access-Control-Request-Method', 'GET');
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8098');
    });

    it('answers a preflight for a closed route without a token', async () => {
      const res = await request(app!.getHttpServer())
        .options('/sync/pull')
        .set('Origin', 'http://localhost:8098')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type');
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8098');
      expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain('authorization');
    });

    it.each(['http://localhost:8081', 'https://localhost:8098', 'http://localhost:8099'])(
      'gives %s no allow-origin header',
      async (origin) => {
        const res = await request(app!.getHttpServer()).get('/health').set('Origin', origin);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
      },
    );
  });

  it('allows no origin when CORS_ORIGINS is empty', async () => {
    process.env.CORS_ORIGINS = '';
    app = await boot();
    const res = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://localhost:8098');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
