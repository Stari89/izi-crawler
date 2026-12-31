import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { readIdentity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { ApiResponseError, ApiUnreachableError } from '../sync/api';
import { createFakeServer, type FakeServer } from '../sync/testing/fake-server';
import { registerNameStartPull } from '../sync/testing/scenario';
import { deleteOnServer } from './delete-my-data';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

let database: Database;
let server: FakeServer;
let keyStore: KeyStore;
let deviceId: string;

beforeEach(async () => {
  database = createTestDatabase();
  await migrate(database, migrations);
  server = createFakeServer();
  keyStore = createMemoryKeyStore();
  await registerNameStartPull({ database, api: server, keyStore });
  ({ deviceId } = (await readIdentity(database))!);
  server.calls.length = 0;
});

afterEach(() => database.close());

const ask = () => deleteOnServer({ api: server, keyStore, deviceId });
const callsOf = () => server.calls.map(({ call }) => call);

describe('deleteOnServer', () => {
  it('gets a token of its own, deletes, and never registers', async () => {
    expect(await ask()).toBe('deleted');
    expect(callsOf()).toEqual(['challenge', 'token', 'deleteMe']);
    expect(server.persons.size).toBe(0);
  });

  it('a device the server does not know is deleted already, and is not registered again', async () => {
    await ask();
    server.calls.length = 0;
    expect(await ask()).toBe('deleted');
    expect(callsOf()).toEqual(['challenge']);
    expect(server.persons.size).toBe(0);
  });

  it('is unreached when the challenge is not answered, or answered with a fault', async () => {
    server.failNext('challenge', new ApiUnreachableError('no answer'));
    expect(await ask()).toBe('unreached');
    server.failNext('challenge', new ApiResponseError(500, null));
    expect(await ask()).toBe('unreached');
    expect(server.persons.size).toBe(1);
  });

  it('is not deleted when the server knew the device and the token did not come', async () => {
    server.failNext('token', new ApiUnreachableError('no answer'));
    expect(await ask()).toBe('not-deleted');
    expect(server.persons.size).toBe(1);
  });

  it('is not deleted when the server refuses the deletion', async () => {
    server.failNext('deleteMe', new ApiResponseError(500, null));
    expect(await ask()).toBe('not-deleted');
  });

  it('is unknown when the deletion left and no answer came', async () => {
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    expect(await ask()).toBe('unknown');
  });

  it('a new token that is refused as invalid means the device was deleted meanwhile', async () => {
    server.failNext('deleteMe', new ApiResponseError(401, 'token_invalid'));
    expect(await ask()).toBe('deleted');
  });

  it('any other 401 is not a deletion', async () => {
    server.failNext('deleteMe', new ApiResponseError(401, 'token_expired'));
    expect(await ask()).toBe('not-deleted');
  });
});
