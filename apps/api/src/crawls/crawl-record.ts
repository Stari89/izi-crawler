import type { CrawlDetailsRecord, CrawlRecord, MemberRecord } from '@izi-crawler/shared';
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
