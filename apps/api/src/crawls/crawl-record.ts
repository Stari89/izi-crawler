import type { CrawlRecord, MemberRecord } from '@izi-crawler/shared';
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
