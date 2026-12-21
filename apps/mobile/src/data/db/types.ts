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
  transaction<T>(work: (tx: Queries) => Promise<T>): Promise<T>;
  // Called once after each commit that wrote, with the tables written. Returns the unsubscribe.
  onChange(listener: (tables: ReadonlySet<string>) => void): () => void;
  close(): Promise<void>;
}
