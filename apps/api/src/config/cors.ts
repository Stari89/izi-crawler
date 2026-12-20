import type { INestApplication } from '@nestjs/common';

// Allow browsers on these origins to call the API. An empty list leaves CORS off.
// The later WebSocket gateway must use the same list; credentials get revisited with sign-in.
export function configureCors(app: INestApplication, origins: readonly string[]): void {
  if (origins.length === 0) return;
  app.enableCors({ origin: [...origins], credentials: false });
}
