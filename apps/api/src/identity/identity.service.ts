import {
  type ProfileRecord,
  type RegisterDeviceRequest,
  registrationMessage,
} from '@izi-crawler/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import { PersonEvents } from '../common/person-events.js';
import { retryTransaction } from '../common/retry-transaction.js';
import { FeedService } from '../feeds/feed.service.js';
import { Device } from './device.entity.js';
import { Person } from './person.entity.js';
import { verifySignature } from './signature.js';
import type { Identity } from './token.service.js';

const UNIQUE_VIOLATION = '23505';

export type RegisterResult = { created: boolean; deviceId: string; personId: string };

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string; driverError?: { code?: string } } | null) ?? {};
  return code.code === UNIQUE_VIOLATION || code.driverError?.code === UNIQUE_VIOLATION;
}

@Injectable()
export class IdentityService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(PersonEvents) private readonly events: PersonEvents,
  ) {}

  /**
   * Deletes the person, every device of theirs, their memberships and requests, and the crawls
   * they were the last member of. One transaction, which locks persons before any crawl: the
   * person, and with them, in ascending ID, the others whose feeds the deletion writes to
   * (`PersonEvents.leavingNeeds`: those who wait to be let into a crawl that goes with the
   * person). The listeners do all the deleting in the crawls, under the crawls' locks, so the
   * final delete of the person cascades into nothing a lock should have covered. A person already
   * gone (a second delete racing the first) is done. A delete that lost a deadlock is run again;
   * when the tries run out the answer is 503, which a device takes as "not reached".
   * A crawl that keeps other members keeps the person's older `member` records (with the name) in
   * its feed and only gains a gone change, and a crawl they started keeps its older `crawl-details`
   * records with their name; what to do with those is an open decision for feature 2.
   */
  deleteMe(identity: Identity): Promise<void> {
    const { personId } = identity;
    return retryTransaction(
      this.ds,
      async (tx) => {
        const held = new Set([personId, ...(await this.events.leavingNeeds(tx, personId))]);
        const locked: { id: string }[] = await tx.query(
          'SELECT id FROM persons WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
          [[...held]],
        );
        if (!locked.some((person) => person.id === personId)) return;
        await this.events.leaving(tx, personId, held);
        // Devices, their challenges, processed actions and the person's feed go with it.
        await tx.delete(Person, { id: personId });
      },
      (cause) => apiError(503, 'try_again', 'The server is busy. Try again', cause),
    );
  }

  async register(request: RegisterDeviceRequest): Promise<RegisterResult> {
    const message = registrationMessage(request);
    if (!verifySignature(message, request.signature, request.publicKey)) {
      throw apiError(401, 'signature_invalid', 'The signature does not match the public key');
    }
    const publicKey = Buffer.from(request.publicKey, 'base64url');
    try {
      return await this.ds.transaction(async (tx) => {
        const known = await this.compareKnown(tx, request, publicKey);
        if (known) return known;
        await tx.insert(Person, {
          id: request.personId,
          name: null,
          feedSeq: 0,
          createdAt: this.clock.now(),
        });
        await tx.insert(Device, {
          id: request.deviceId,
          personId: request.personId,
          publicKey,
          createdAt: this.clock.now(),
        });
        await this.feeds.appendToPerson(tx, request.personId, {
          kind: 'profile',
          id: request.personId,
          record: { personId: request.personId, name: null } satisfies ProfileRecord,
        });
        return { created: true, deviceId: request.deviceId, personId: request.personId };
      });
    } catch (error) {
      // A racing request may have committed between our reads and our inserts, which shows as a
      // unique violation or as a 409 from a read that came too late. Look again and answer from
      // what is there: the same request is then 200, anything else 409.
      const raced =
        isUniqueViolation(error) || (error instanceof HttpException && error.getStatus() === 409);
      if (!raced) throw error;
      const known = await this.ds.transaction((tx) => this.compareKnown(tx, request, publicKey));
      if (known) return known;
      throw error;
    }
  }

  /**
   * Answers an existing registration: the same request again is not created, anything that
   * clashes with it throws 409. Returns null when nothing clashes and the request is new.
   */
  private async compareKnown(
    tx: EntityManager,
    request: RegisterDeviceRequest,
    publicKey: Buffer,
  ): Promise<RegisterResult | null> {
    const device = await tx.findOneBy(Device, { id: request.deviceId });
    if (device) {
      if (device.personId === request.personId && device.publicKey.equals(publicKey)) {
        return { created: false, deviceId: device.id, personId: device.personId };
      }
      throw apiError(409, 'device_exists', 'This device ID is already registered');
    }
    if (await tx.existsBy(Device, { publicKey })) {
      throw apiError(409, 'device_exists', 'This public key is already registered');
    }
    if (await tx.existsBy(Person, { id: request.personId })) {
      throw apiError(409, 'person_exists', 'This person ID is already in use');
    }
    return null;
  }
}
