import { expect, type Page, test as base } from '@playwright/test';

// Collects a page's errors and its console errors and warnings. The arguments are included
// because React's messages are format strings ("%s prop ...") with the names in the arguments.
// For a second page a test opens itself: it awaits the result at its end and expects none.
export function watchProblems(page: Page): () => Promise<string[]> {
  const pending: Promise<string>[] = [];
  page.on('pageerror', (error) => pending.push(Promise.resolve(`pageerror: ${error.message}`)));
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    pending.push(
      Promise.all(message.args().map((arg) => arg.jsonValue().catch(() => '?'))).then(
        (args) => `console ${message.type()}: ${args.length ? args.join(' ') : message.text()}`,
      ),
    );
  });
  return () => Promise.all(pending);
}

// Every test collects them for its page, and fails if there was any.
export const test = base.extend<{ problems: void }>({
  problems: [
    async ({ page }, use) => {
      const problems = watchProblems(page);
      await use();
      expect(await problems()).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
