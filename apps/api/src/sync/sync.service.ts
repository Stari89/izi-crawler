import {
  type ActionEnvelope,
  type ActionResult,
  type CrawlFeedResult,
  type CrawlChange,
  type CrawlChangeOnWire,
  type PersonChange as PersonChangeOnWire,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  REFUSALS,
  type RefusalCode,
} from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, In } from 'typeorm';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import { retryTransaction } from '../common/retry-transaction.js';
import { CrawlLocks } from '../crawls/crawl-locks.js';
import { isForReader, readableCrawls } from '../crawls/crawl-readers.js';
import { FeedService } from '../feeds/feed.service.js';
import type { Identity } from '../identity/token.service.js';
import { ACTION_HANDLERS, type ActionHandler, type ActionOutcome } from './action-handler.js';
import { correctTime } from './clock-correction.js';
import { ProcessedAction } from './processed-action.entity.js';

type Batch = { tx: EntityManager; personId: string; sentAt: Date; now: Date };

/** A stored change, as both feeds keep it. */
type StoredChange = { seq: number; kind: string; recordId: string; record: unknown };

/**
 * Takes a device's outbox actions and answers each one: accepted or refused. Gives a device the
 * changes after the positions it has, in its person's feed and in the crawls it may read.
 */
@Injectable()
export class SyncService {
  private readonly handlers: Map<string, ActionHandler<unknown>>;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ACTION_HANDLERS) handlers: ActionHandler<unknown>[],
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(CrawlLocks) private readonly crawlLocks: CrawlLocks,
  ) {
    this.handlers = new Map();
    for (const handler of handlers) {
      if (this.handlers.has(handler.type)) {
        throw new Error(`Two action handlers for ${handler.type}`);
      }
      this.handlers.set(handler.type, handler);
    }
  }

  /**
   * One transaction for the whole batch. Any unexpected error rolls it all back; the device sends
   * the batch again, and the stored answers make that safe. Its locks come first, in the order
   * every transaction keeps: the person, then crawls in ascending ID: the person's crawls that
   * are on, and the crawls of theirs that the actions name (`CrawlLocks.lockCrawlsOfPush`).
   * A batch that lost a deadlock is run again; when the tries run out the answer is 503, which a
   * device takes as "not reached" and sends again later. Never 409: that stops a device's sync.
   */
  push(identity: Identity, request: PushRequest): Promise<PushResponse> {
    const now = this.clock.now();
    const sentAt = new Date(request.sentAt);
    const namedCrawls = crawlsNamedBy(request.actions);
    return retryTransaction(
      this.ds,
      async (tx) => {
        // Two batches of one person never interleave: the second waits here for the first.
        const locked: unknown[] = await tx.query(
          'SELECT id FROM persons WHERE id = $1 FOR UPDATE',
          [identity.personId],
        );
        if (locked.length === 0) throw personGone();
        await this.crawlLocks.lockCrawlsOfPush(tx, identity.personId, namedCrawls);
        const batch: Batch = { tx, personId: identity.personId, sentAt, now };
        const results: ActionResult[] = [];
        for (const action of request.actions) results.push(await this.process(batch, action));
        return { results };
      },
      (cause) => apiError(503, 'try_again', 'The server is busy. Try again', cause),
    );
  }

  /**
   * One read-only transaction with one snapshot for the whole pull. What the person may read is
   * decided for the person from the token (`readableCrawls`): a member reads a crawl's whole feed,
   * someone who left reads it up to the moment they left until the crawl ends, and a crawl that is
   * neither looks exactly like one that does not exist, and nothing of it is read. Of what is read,
   * a request to join is sent only to someone who may answer it now (`isForReader`).
   */
  pull(identity: Identity, request: PullRequest): Promise<PullResponse> {
    const { personId } = identity;
    return this.ds.transaction('REPEATABLE READ', async (tx) => {
      await tx.query('SET TRANSACTION READ ONLY');
      const found: unknown[] = await tx.query('SELECT id FROM persons WHERE id = $1', [personId]);
      if (found.length === 0) throw personGone();
      const requested = [...new Set(request.crawls.map((c) => c.crawlId))];
      const readable = await readableCrawls(tx, personId, requested);

      const person = await this.feeds.readPerson(tx, personId, request.person.after);
      const crawls: CrawlFeedResult[] = [];
      for (const { crawlId, after } of request.crawls) {
        const access = readable.get(crawlId);
        if (!access) {
          crawls.push({ crawlId, status: 'unavailable' });
          continue;
        }
        const page = await this.feeds.readCrawl(tx, crawlId, after, access.upTo);
        crawls.push({
          crawlId,
          status: 'ok',
          // A change that is not this reader's to have keeps its number and nothing else.
          changes: page.changes.map((change): CrawlChangeOnWire =>
            isForReader(change, access) ? onWire<CrawlChange>(change) : { seq: change.seq },
          ),
          position: page.position,
          more: page.more,
        });
      }
      return {
        person: {
          changes: person.changes.map(onWire<PersonChangeOnWire>),
          position: person.position,
          more: person.more,
        },
        crawls,
      };
    });
  }

  private async process(batch: Batch, action: ActionEnvelope): Promise<ActionResult> {
    const { tx, personId, now } = batch;
    const stored = await tx.findOneBy(ProcessedAction, { actionId: action.id });
    if (stored) {
      // An ID another person used first is not this person's repeat: refuse, and store nothing.
      if (stored.personId !== personId) return result(action.id, refusal('invalid_action'));
      if (stored.status === 'accepted') return result(action.id, { status: 'accepted' });
      return {
        id: action.id,
        status: 'refused',
        code: stored.code as RefusalCode,
        reason: stored.reason ?? REFUSALS[stored.code as RefusalCode],
      };
    }

    const outcome = await this.decide(batch, action);
    await tx.insert(ProcessedAction, {
      actionId: action.id,
      personId,
      type: action.type,
      status: outcome.status,
      code: outcome.status === 'refused' ? outcome.code : null,
      reason: outcome.status === 'refused' ? REFUSALS[outcome.code] : null,
      receivedAt: now,
    });
    return result(action.id, outcome);
  }

  private async decide(batch: Batch, action: ActionEnvelope): Promise<ActionOutcome> {
    const { tx, personId, sentAt, now } = batch;
    const dependsOn = [...new Set(action.dependsOn ?? [])];
    if (dependsOn.length > 0) {
      const accepted = await tx.countBy(ProcessedAction, {
        actionId: In(dependsOn),
        personId,
        status: 'accepted',
      });
      if (accepted < dependsOn.length) return refusal('depends_on_refused');
    }

    const handler = this.handlers.get(action.type);
    if (!handler) return refusal('invalid_action');
    const parsed = handler.schema.safeParse(action);
    if (!parsed.success) return refusal(handler.invalidCode?.(parsed.error) ?? 'invalid_action');

    return handler.handle(parsed.data, {
      tx,
      personId,
      happenedAt: correctTime(new Date(action.happenedAt), sentAt, now),
      now,
    });
  }
}

const uuidSchema = z.uuid();

/**
 * The crawls a push's actions belong to: the `crawlId` at the top of each action, read off the
 * envelope before any action's type is. Only what is a UUID: anything else names no crawl, and
 * its action is refused by its own schema later.
 */
function crawlsNamedBy(actions: ActionEnvelope[]): string[] {
  const ids = new Set<string>();
  for (const action of actions) {
    const crawlId: unknown = action.crawlId;
    if (typeof crawlId === 'string' && uuidSchema.safeParse(crawlId).success) {
      ids.add(crawlId.toLowerCase());
    }
  }
  return [...ids];
}

/** A stored change as the device gets it: a null record is sent as gone. */
function onWire<C extends PersonChangeOnWire | CrawlChange>(change: StoredChange): C {
  const { seq, kind, recordId: id, record } = change;
  return (record === null ? { seq, kind, id, gone: true } : { seq, kind, id, record }) as C;
}

/** The person was deleted after the guard let the request in: their token no longer holds. */
function personGone() {
  return apiError(401, 'token_invalid', 'The access token is not valid');
}

function refusal(code: RefusalCode): ActionOutcome {
  return { status: 'refused', code };
}

function result(id: string, outcome: ActionOutcome): ActionResult {
  if (outcome.status === 'accepted') return { id, status: 'accepted' };
  return { id, status: 'refused', code: outcome.code, reason: REFUSALS[outcome.code] };
}
