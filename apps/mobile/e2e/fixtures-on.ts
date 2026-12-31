import type { Browser } from '@playwright/test';

import { expect } from './problems';

// Whether this build has fixtures, as the page itself says on Dev → Database ("Fixtures: on|off").
// The environment cannot tell: a dev server has fixtures, the built web image has none.
export async function fixturesOn(browser: Browser, baseURL: string | undefined): Promise<boolean> {
  const page = await browser.newPage({ baseURL });
  try {
    await page.goto('/dev/database');
    const line = page.getByText(/^Fixtures: (on|off)$/);
    await expect(line).toBeVisible();
    return (await line.textContent()) === 'Fixtures: on';
  } finally {
    await page.close();
  }
}
