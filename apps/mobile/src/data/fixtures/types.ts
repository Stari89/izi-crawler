import type { Queries } from '../db/types';

export type Fixture = {
  name: string;
  // ISO time the fixture pins the clock to.
  clock: string;
  load(db: Queries): Promise<void>;
};
