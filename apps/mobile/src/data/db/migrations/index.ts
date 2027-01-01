import type { Migration } from '../migrate';
import { meta } from './0001-meta';
import { sync } from './0002-sync';
import { crawlDetails } from './0003-crawl-details';

export const migrations: readonly Migration[] = [meta, sync, crawlDetails];
