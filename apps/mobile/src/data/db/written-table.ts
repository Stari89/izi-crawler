const WRITE =
  /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|(\w+))/i;

// The table a write statement changes, in lower case (SQLite names are case-insensitive), or null for anything that does not write.
export function writtenTable(sql: string): string | null {
  const match = WRITE.exec(sql);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? match[4])?.toLowerCase() ?? null;
}
