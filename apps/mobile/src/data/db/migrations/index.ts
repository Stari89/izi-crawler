import type { Migration } from '../migrate';
import { meta } from './0001-meta';
import { sync } from './0002-sync';
import { crawlDetails } from './0003-crawl-details';
import { myJoinRequest } from './0004-my-join-request';
import { crawlJoinRequests } from './0005-crawl-join-requests';
import { leavingAndRemoval } from './0006-leaving-and-removal';
import { checkIns } from './0007-check-ins';

export const migrations: readonly Migration[] = [
  meta,
  sync,
  crawlDetails,
  myJoinRequest,
  crawlJoinRequests,
  leavingAndRemoval,
  checkIns,
];
