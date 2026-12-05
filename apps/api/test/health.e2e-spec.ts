import type { HealthResponse } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
// ConfigModule.forRoot() reads process.env when app.module is first evaluated,
// so re-import the module graph after changing the environment.
async function boot(): Promise<INestApplication> {
  vi.resetModules();
  const { AppModule } = await import('../src/app.module.js');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('GET /health', () => {
  let app: INestApplication | undefined;
  const originalEndpoint = process.env.S3_ENDPOINT;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (originalEndpoint === undefined) delete process.env.S3_ENDPOINT;
    else process.env.S3_ENDPOINT = originalEndpoint;
  });

  it('returns 200 with both checks up', async () => {
    app = await boot();
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    const body = res.body as HealthResponse;
    expect(body.status).toBe('ok');
    expect(body.checks).toEqual({ database: 'up', storage: 'up' });
  });

  it('returns 503 within 3 s when storage is unreachable', async () => {
    process.env.S3_ENDPOINT = 'http://127.0.0.1:1';
    app = await boot();
    const started = Date.now();
    const res = await request(app.getHttpServer()).get('/health');
    expect(Date.now() - started).toBeLessThan(3000);
    expect(res.status).toBe(503);
    const body = res.body as HealthResponse;
    expect(body.status).toBe('degraded');
    expect(body.checks).toEqual({ database: 'up', storage: 'down' });
  });
});
