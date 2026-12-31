import { registrationMessage, tokenMessage } from '@izi-crawler/shared';

import { now } from '../clock';
import type { Database } from '../db/types';
import { ensureIdentity, type Identity, markRegistered, signText } from '../identity/identity';
import type { KeyStore } from '../identity/key-store';
import { ApiResponseError, type SyncApi } from './api';
import { restartPersonFeed } from './pull';

export type Session = {
  // Runs call with a valid token. On 401 token_expired or token_invalid: a new token, and the call once more.
  withToken<T>(call: (accessToken: string) => Promise<T>): Promise<T>;
};

const RENEW_BEFORE_MS = 60_000;

type Token = { accessToken: string; endsAt: number };
// One per withToken call: the device registers again at most once in it.
type Recovery = { registeredAgain: boolean };

const isRefusedToken = (error: unknown) =>
  error instanceof ApiResponseError &&
  error.status === 401 &&
  (error.code === 'token_expired' || error.code === 'token_invalid');

const isUnknownDevice = (error: unknown) =>
  error instanceof ApiResponseError && error.code === 'device_unknown';

export function createSession(deps: {
  database: Database;
  api: SyncApi;
  keyStore: KeyStore;
}): Session {
  const { database, api, keyStore } = deps;
  // The token is held here only and never stored.
  let held: Token | null = null;
  let preparing: Promise<string> | null = null;

  async function register({ deviceId, personId, publicKey }: Identity) {
    const signature = await signText(
      keyStore,
      registrationMessage({ deviceId, personId, publicKey }),
    );
    await api.registerDevice({ deviceId, personId, publicKey, signature });
    await markRegistered(database, true);
  }

  async function askChallenge(identity: Identity, recovery: Recovery) {
    const request = { deviceId: identity.deviceId };
    try {
      return await api.challenge(request);
    } catch (error) {
      if (!isUnknownDevice(error) || recovery.registeredAgain) throw error;
      recovery.registeredAgain = true;
      // The server no longer knows this person. Their feed starts again from 1, and could grow past
      // the stored position before the next pull.
      await database.transaction(async (tx) => {
        await markRegistered(tx, false);
        await restartPersonFeed(tx);
      });
      await register(identity);
      return api.challenge(request);
    }
  }

  async function prepare(recovery: Recovery): Promise<string> {
    const identity = await ensureIdentity(database, keyStore);
    if (!identity.registered) await register(identity);
    if (held && held.endsAt - now().getTime() > RENEW_BEFORE_MS) return held.accessToken;

    const { challengeId, nonce } = await askChallenge(identity, recovery);
    const signature = await signText(keyStore, tokenMessage({ challengeId, nonce }));
    const { accessToken, expiresInSeconds } = await api.token({ challengeId, signature });
    held = { accessToken, endsAt: now().getTime() + expiresInSeconds * 1000 };
    return accessToken;
  }

  // Calls made at the same time share one registration and one token request.
  function readyToken(recovery: Recovery): Promise<string> {
    preparing ??= prepare(recovery).finally(() => {
      preparing = null;
    });
    return preparing;
  }

  return {
    async withToken(call) {
      const recovery: Recovery = { registeredAgain: false };
      const accessToken = await readyToken(recovery);
      try {
        return await call(accessToken);
      } catch (error) {
        if (!isRefusedToken(error)) throw error;
        // Another call may already have replaced it.
        if (held?.accessToken === accessToken) held = null;
        return call(await readyToken(recovery));
      }
    },
  };
}
