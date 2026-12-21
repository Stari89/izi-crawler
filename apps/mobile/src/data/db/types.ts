export type SqlValue = string | number | null | Uint8Array;
export type Row = Record<string, SqlValue>;

// The per-platform piece. No transactions, no events.
export interface Engine {
  run(sql: string, params: readonly SqlValue[]): Promise<void>;
  all(sql: string, params: readonly SqlValue[]): Promise<Row[]>;
  close(): Promise<void>;
}

export interface Queries {
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  all<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  get<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
}

export interface Database extends Queries {
  // Runs work inside BEGIN IMMEDIATE ... COMMIT. A throw rolls back and rethrows.
  // Two traps. Inside `work`, use only the `tx` it is given: a db.run/all/get there is queued
  // behind this transaction and waits for ever (nothing detects it at run time). And `tx` is dead
  // once `work` has settled: a call on it later (an un-awaited tx.run) rejects, so await every tx call.
  transaction<T>(work: (tx: Queries) => Promise<T>): Promise<T>;
  // Called once after each commit that wrote, with the tables written. Returns the unsubscribe.
  onChange(listener: (tables: ReadonlySet<string>) => void): () => void;
  close(): Promise<void>;
}
