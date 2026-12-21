import type { Migration } from '../migrate';
import { meta } from './0001-meta';

export const migrations: readonly Migration[] = [meta];
