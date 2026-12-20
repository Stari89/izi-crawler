import type { FullConfig } from '@playwright/test';

import { resolveApiUrl } from '../src/api/api-url';

// The smoke test calls the API from the browser, so it needs the API up and willing to answer the
// page's origin. Check both once, before any test, and say what to do.
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) throw new Error('The Playwright config has no baseURL.');
  const { hostname, origin } = new URL(baseURL);
  const api = resolveApiUrl(undefined, undefined, hostname);

  let response: Response;
  try {
    response = await fetch(`${api}/health`, {
      headers: { Origin: origin },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new Error(
      `The API is not answering at ${api}/health. Locally: npm run dev:infra, npm run db:migrate, npm run dev:api.`,
    );
  }
  if (response.headers.get('access-control-allow-origin') !== origin) {
    throw new Error(
      `The API at ${api} does not allow ${origin}. Add it to CORS_ORIGINS in .env (see .env.example) and restart the API.`,
    );
  }
}
