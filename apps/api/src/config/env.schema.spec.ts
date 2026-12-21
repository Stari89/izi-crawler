import { validateEnv } from './env.schema.js';

const validFixture = {
  DB_HOST: 'localhost',
  DB_PORT: '5432',
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'izi',
  S3_ENDPOINT: 'http://localhost:3900',
  S3_REGION: 'garage',
  S3_BUCKET: 'bucket',
  S3_ACCESS_KEY: 'key',
  S3_SECRET_KEY: 'secret',
  AUTH_TOKEN_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('coerces DB_PORT to a number', () => {
    const env = validateEnv({ ...validFixture, PORT: '4000', APP_VERSION: '1.2.3' });
    expect(env.DB_PORT).toBe(5432);
    expect(env.PORT).toBe(4000);
    expect(env.APP_VERSION).toBe('1.2.3');
  });

  it('throws naming a missing S3_BUCKET', () => {
    const rest: Record<string, unknown> = { ...validFixture };
    delete rest.S3_BUCKET;
    expect(() => validateEnv(rest)).toThrow(/S3_BUCKET/);
  });

  it('throws naming an invalid DB_PORT', () => {
    expect(() => validateEnv({ ...validFixture, DB_PORT: 'abc' })).toThrow(/DB_PORT/);
  });

  it('throws naming an invalid S3_ENDPOINT', () => {
    expect(() => validateEnv({ ...validFixture, S3_ENDPOINT: 'not a url' })).toThrow(/S3_ENDPOINT/);
  });

  it('defaults PORT to 3000 and APP_VERSION to dev', () => {
    const env = validateEnv(validFixture);
    expect(env.PORT).toBe(3000);
    expect(env.APP_VERSION).toBe('dev');
  });

  it('lists every invalid key', () => {
    expect(() => validateEnv({})).toThrow(/DB_HOST[\s\S]*S3_SECRET_KEY/);
  });

  it('parses CORS_ORIGINS into a list', () => {
    const env = validateEnv({
      ...validFixture,
      CORS_ORIGINS: ' https://a.example , http://localhost:8098 ',
    });
    expect(env.CORS_ORIGINS).toEqual(['https://a.example', 'http://localhost:8098']);
  });

  it('defaults CORS_ORIGINS to no origins', () => {
    expect(validateEnv(validFixture).CORS_ORIGINS).toEqual([]);
    expect(validateEnv({ ...validFixture, CORS_ORIGINS: '' }).CORS_ORIGINS).toEqual([]);
  });

  it.each(['https://a.example/', '*', 'a.example', 'https://a.example/path'])(
    'rejects a CORS_ORIGINS entry that is not an origin: %s',
    (entry) => {
      expect(() => validateEnv({ ...validFixture, CORS_ORIGINS: entry })).toThrow(/CORS_ORIGINS/);
    },
  );

  it('refuses an environment without AUTH_TOKEN_SECRET', () => {
    const rest: Record<string, unknown> = { ...validFixture };
    delete rest.AUTH_TOKEN_SECRET;
    expect(() => validateEnv(rest)).toThrow(/AUTH_TOKEN_SECRET/);
  });

  it('refuses an AUTH_TOKEN_SECRET shorter than 32 characters', () => {
    expect(() => validateEnv({ ...validFixture, AUTH_TOKEN_SECRET: 'x'.repeat(31) })).toThrow(
      /AUTH_TOKEN_SECRET/,
    );
  });
});
