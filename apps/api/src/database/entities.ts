import { Crawl } from '../crawls/crawl.entity.js';
import { CrawlMember } from '../crawls/crawl-member.entity.js';
import { CrawlPastMember } from '../crawls/crawl-past-member.entity.js';
import { JoinRequest } from '../crawls/join-request.entity.js';
import { CrawlChange } from '../feeds/crawl-change.entity.js';
import { PersonChange } from '../feeds/person-change.entity.js';
import { AuthChallenge } from '../identity/auth-challenge.entity.js';
import { Device } from '../identity/device.entity.js';
import { Person } from '../identity/person.entity.js';
import { ProcessedAction } from '../sync/processed-action.entity.js';

// Single source of truth for TypeORM entities, used by the Nest app and the TypeORM CLI
// (the CLI never runs Nest's autoLoadEntities). Every new entity class MUST be added here.
export const entities: (new (...args: never[]) => object)[] = [
  Person,
  Device,
  AuthChallenge,
  Crawl,
  CrawlMember,
  CrawlPastMember,
  JoinRequest,
  PersonChange,
  CrawlChange,
  ProcessedAction,
];
