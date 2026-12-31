import type { Migration } from '../migrate';
import { meta } from './0001-meta';
import { sync } from './0002-sync';

export const migrations: readonly Migration[] = [meta, sync];
