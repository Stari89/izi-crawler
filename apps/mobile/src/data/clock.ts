let source: () => Date = () => new Date();

export function now(): Date {
  return source();
}

export function nowIso(): string {
  return now().toISOString();
}

export function setClock(next: () => Date): void {
  source = next;
}

export function resetClock(): void {
  source = () => new Date();
}
