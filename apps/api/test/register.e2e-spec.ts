import { registrationMessage } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { bootTestApp, restoreDbName } from './support/app.js';
import { makeDevice, register, uuidV7 } from './support/device.js';

describe('POST /devices', () => {
  let app: INestApplication;
  let ds: DataSource;

  beforeAll(async () => {
    ({ app, ds } = await bootTestApp());
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(async () => {
    await ds.query('TRUNCATE persons CASCADE');
  });

  const count = async (table: string): Promise<number> => {
    const rows: { n: string }[] = await ds.query(`SELECT count(*) AS n FROM ${table}`);
    return Number(rows[0]!.n);
  };

  it('a second boot in the same file works', async () => {
    const second = await bootTestApp();
    await second.app.close();
    expect(second.ds.options.database).toBe(process.env.DB_NAME);
  });

  it('a good signature creates the device and its person', async () => {
    const device = makeDevice();
    const res = await register(app, device);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ deviceId: device.deviceId, personId: device.personId });
    expect(await count('devices')).toBe(1);
    expect(await count('persons')).toBe(1);
    const feed: { seq: string; kind: string; record_id: string; record: unknown }[] =
      await ds.query(
        'SELECT seq, kind, record_id, record FROM person_changes WHERE person_id = $1',
        [device.personId],
      );
    expect(feed).toHaveLength(1);
    expect(Number(feed[0]!.seq)).toBe(1);
    expect(feed[0]!.kind).toBe('profile');
    expect(feed[0]!.record_id).toBe(device.personId);
    expect(feed[0]!.record).toEqual({ personId: device.personId, name: null });
  });

  it('the same request again is 200 and creates nothing', async () => {
    const device = makeDevice();
    expect((await register(app, device)).status).toBe(201);
    const again = await register(app, device);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ deviceId: device.deviceId, personId: device.personId });
    expect(await count('devices')).toBe(1);
    expect(await count('persons')).toBe(1);
    expect(await count('person_changes')).toBe(1);
  });

  it('two identical requests at once make one device and answer without a 500', async () => {
    const device = makeDevice();
    const results = await Promise.all([register(app, device), register(app, device)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await count('devices')).toBe(1);
    expect(await count('person_changes')).toBe(1);
  });

  it('a signature by another key is 401 signature_invalid and creates nothing', async () => {
    const device = makeDevice();
    const other = makeDevice();
    const res = await register(app, device, {
      signature: other.sign(registrationMessage(device)),
    });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'signature_invalid' });
    expect(await count('devices')).toBe(0);
    expect(await count('persons')).toBe(0);
  });

  it('a signature over another person ID is 401', async () => {
    const device = makeDevice();
    const res = await register(app, device, {
      signature: device.sign(registrationMessage({ ...device, personId: uuidV7() })),
    });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'signature_invalid' });
    expect(await count('devices')).toBe(0);
  });

  it('a known device ID with another key is 409 device_exists', async () => {
    const device = makeDevice();
    expect((await register(app, device)).status).toBe(201);
    const other = makeDevice();
    const imposter = { ...other, deviceId: device.deviceId, personId: device.personId };
    const res = await register(app, imposter);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ statusCode: 409, code: 'device_exists' });
    expect(await count('devices')).toBe(1);
  });

  it('a known device ID with another person is 409 device_exists', async () => {
    const device = makeDevice();
    expect((await register(app, device)).status).toBe(201);
    const moved = { ...device, personId: uuidV7() };
    const res = await register(app, moved);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'device_exists' });
    expect(await count('persons')).toBe(1);
  });

  it('a public key held by another device is 409 device_exists', async () => {
    const device = makeDevice();
    expect((await register(app, device)).status).toBe(201);
    const clone = { ...device, deviceId: uuidV7(), personId: uuidV7() };
    const res = await register(app, clone);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'device_exists' });
    expect(await count('devices')).toBe(1);
    expect(await count('persons')).toBe(1);
  });

  it('a known person ID from a new device is 409 person_exists', async () => {
    const device = makeDevice();
    expect((await register(app, device)).status).toBe(201);
    const second = { ...makeDevice(), personId: device.personId };
    const res = await register(app, second);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ statusCode: 409, code: 'person_exists' });
    expect(await count('devices')).toBe(1);
  });

  it('a version 4 device ID is 400 invalid_request', async () => {
    const device = makeDevice();
    const res = await register(app, device, { deviceId: crypto.randomUUID() });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
  });
});
