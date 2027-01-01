import { readFileSync } from 'node:fs';
import path from 'node:path';

import { APP_SCHEME, appInviteLink, webInviteLink } from './invite-link';

it('makes the two links of a code', () => {
  expect(webInviteLink('https://staging.example.org', 'K7P2QX')).toBe(
    'https://staging.example.org/join/K7P2QX',
  );
  expect(appInviteLink('K7P2QX')).toBe('izicrawler://join/K7P2QX');
});

it("uses the app's own scheme, as app.config.ts has it", () => {
  const config = readFileSync(path.join(__dirname, '..', '..', 'app.config.ts'), 'utf8');
  expect(config).toContain(`scheme: '${APP_SCHEME}'`);
});
