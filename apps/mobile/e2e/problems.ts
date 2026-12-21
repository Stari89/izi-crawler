import { expect, test as base } from '@playwright/test';

// Every test collects page errors and console errors and warnings, and fails if there was any.
// The arguments are included because React's messages are format strings ("%s prop ...") with the names in the arguments.
export const test = base.extend<{ problems: void }>({
  problems: [
    async ({ page }, use) => {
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
      await use();
      expect(await Promise.all(pending)).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
