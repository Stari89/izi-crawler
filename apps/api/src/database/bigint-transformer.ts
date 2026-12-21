import type { ValueTransformer } from 'typeorm';

/** Postgres returns bigint as a string; our counters stay far below 2^53. */
export const bigintAsNumber: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
