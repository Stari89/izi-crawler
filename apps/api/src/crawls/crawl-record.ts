import type {
  CrawlDetailsRecord,
  CrawlRecord,
  MemberRecord,
  MyCrawlRecord,
} from '@izi-crawler/shared';
import type { Person } from '../identity/person.entity.js';
import type { CrawlMember } from './crawl-member.entity.js';
import type { Crawl } from './crawl.entity.js';

export function toCrawlRecord(crawl: Crawl): CrawlRecord {
  return {
    id: crawl.id,
    name: crawl.name,
    startedAt: crawl.startedAt.toISOString(),
    endedAt: crawl.endedAt?.toISOString() ?? null,
  };
}

/**
 * The crawl as one person's own feed has it. `leftAt` is when that person left, and null for a
 * member: it is always written, so a record for someone who was let back in clears the older one.
 * The record is built per person, never shared between a member and someone who left.
 */
export function toMyCrawlRecord(crawl: Crawl, leftAt: Date | null): MyCrawlRecord {
  return { ...toCrawlRecord(crawl), leftAt: leftAt?.toISOString() ?? null };
}

/**
 * What only members get of a crawl. `startedByName` is the starter's name at the moment the
 * record is written: a later name does not write it again.
 */
export function toCrawlDetailsRecord(
  crawl: Crawl,
  startedByName: string | null,
): CrawlDetailsRecord {
  return {
    crawlId: crawl.id,
    inviteCode: crawl.inviteCode,
    letsIn: crawl.letsIn,
    startedByName,
  };
}

/** A member as the crawl's feed shows it, with the person's current name. */
export function toMemberRecord(member: CrawlMember, person: Pick<Person, 'name'>): MemberRecord {
  return {
    crawlId: member.crawlId,
    personId: member.personId,
    name: person.name,
    isAdmin: member.isAdmin,
    joinedAt: member.joinedAt.toISOString(),
  };
}
