import { render, renderHook, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import type { Crawl } from '@/data/crawls';
import { resetToHome } from '@/navigation/go-home';

import { RealPastCrawl } from './RealPastCrawl';
import { useEndedExit } from './use-ended-exit';

// What a crawl's screen does when it is beneath another, or when a later address names another
// fixture. The router is replaced here, because the flow tests cannot show it: their router
// lets a screen beneath the top redirect without moving the one on top, and the phones do not.

let mockIsFocused = true;
let mockFixture: string | undefined;
jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused,
  useGlobalSearchParams: () => ({ fixture: mockFixture }),
  Redirect: ({ href }: { href: unknown }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text: RNText } = require('react-native') as typeof import('react-native');
    return <RNText>{`redirect ${JSON.stringify(href)}`}</RNText>;
  },
  Stack: { Screen: () => null },
}));
jest.mock('@/navigation/go-home', () => ({ resetToHome: jest.fn() }));

let mockCrawlData: { crawl: Crawl; members: [] } | null | undefined;
jest.mock('@/data/crawls', () => ({
  ...jest.requireActual('@/data/crawls'),
  useCrawl: () => mockCrawlData,
}));
// The Past crawl also reads the crawl's stops and offers "Discard": no database is open here.
jest.mock('@/data/stops', () => ({
  ...jest.requireActual('@/data/stops'),
  useStops: () => ({ stops: [], current: null, refused: [] }),
}));
jest.mock('@/data/DatabaseProvider', () => ({ useDatabase: () => ({}) }));

const live: Crawl = {
  id: 'c1',
  name: null,
  startedAt: '2026-12-31T20:00:00.000Z',
  endedAt: null,
  leftAt: null,
  sendState: 'sent',
  refusalReason: null,
  startActionId: null,
  startOnItsWay: false,
};
const ended: Crawl = { ...live, endedAt: '2026-12-31T23:00:00.000Z' };

beforeEach(() => {
  mockIsFocused = true;
  mockFixture = undefined;
  mockCrawlData = undefined;
  jest.mocked(resetToHome).mockClear();
});

describe('useEndedExit', () => {
  const rendered = async (crawl: Crawl | null | undefined) =>
    renderHook(({ crawl: c }: { crawl: Crawl | null | undefined }) => useEndedExit(c), {
      initialProps: { crawl },
    });

  it('a live crawl, a missing one and one not read yet change nothing', async () => {
    expect((await rendered(live)).result.current).toBe('none');
    expect((await rendered(null)).result.current).toBe('none');
    expect((await rendered(undefined)).result.current).toBe('none');
    expect(resetToHome).not.toHaveBeenCalled();
  });

  it('a crawl that had ended before the screen showed it gives way to its Past crawl', async () => {
    expect((await rendered(ended)).result.current).toBe('past');
    expect(resetToHome).not.toHaveBeenCalled();
  });

  it('a crawl that ends while the screen shows it resets to Crawls, once', async () => {
    const hook = await rendered(live);
    await hook.rerender({ crawl: ended });
    expect(hook.result.current).toBe('blank');
    expect(resetToHome).toHaveBeenCalledTimes(1);
    await hook.rerender({ crawl: ended });
    expect(resetToHome).toHaveBeenCalledTimes(1);
  });

  it('a screen beneath another shows nothing for an ended crawl and redirects nowhere', async () => {
    mockIsFocused = false;
    expect((await rendered(ended)).result.current).toBe('blank');
    expect(resetToHome).not.toHaveBeenCalled();
  });

  it('a screen beneath another, whose crawl ends, resets only when it comes to the top', async () => {
    const hook = await rendered(live);
    mockIsFocused = false;
    await hook.rerender({ crawl: ended });
    expect(hook.result.current).toBe('blank');
    expect(resetToHome).not.toHaveBeenCalled();
    mockIsFocused = true;
    await hook.rerender({ crawl: ended });
    expect(resetToHome).toHaveBeenCalledTimes(1);
  });

  const left: Crawl = { ...live, leftAt: '2026-12-31T22:00:00.000Z' };

  it('a crawl the person had left before the screen showed it gives way to its Past crawl', async () => {
    expect((await rendered(left)).result.current).toBe('past');
    expect(resetToHome).not.toHaveBeenCalled();
  });

  it('a crawl the person leaves while the screen shows it resets to Crawls, once', async () => {
    const hook = await rendered(live);
    await hook.rerender({ crawl: left });
    expect(hook.result.current).toBe('blank');
    expect(resetToHome).toHaveBeenCalledTimes(1);
    // It ends later, with the screen still there for a moment: nothing more.
    await hook.rerender({ crawl: { ...left, endedAt: '2026-12-31T23:00:00.000Z' } });
    expect(resetToHome).toHaveBeenCalledTimes(1);
  });

  it('a crawl that goes from the device while the screen shows it resets to Crawls', async () => {
    const hook = await rendered(live);
    await hook.rerender({ crawl: null });
    expect(hook.result.current).toBe('blank');
    expect(resetToHome).toHaveBeenCalledTimes(1);
  });

  it('a screen beneath another, whose crawl goes, resets only when it comes to the top', async () => {
    const hook = await rendered(live);
    mockIsFocused = false;
    await hook.rerender({ crawl: null });
    expect(hook.result.current).toBe('blank');
    expect(resetToHome).not.toHaveBeenCalled();
    mockIsFocused = true;
    await hook.rerender({ crawl: null });
    expect(resetToHome).toHaveBeenCalledTimes(1);
  });

  it("a crawl whose start is refused while the screen shows it is the screen's own to handle", async () => {
    const hook = await rendered({ ...live, sendState: 'waiting' });
    await hook.rerender({ crawl: { ...live, sendState: 'refused' } });
    expect(hook.result.current).toBe('none');
    expect(resetToHome).not.toHaveBeenCalled();
  });

  it('a crawl seen live in one fixture and missing in another did not go here', async () => {
    mockFixture = 'in-a-crawl';
    const hook = await rendered(live);
    mockFixture = 'removed';
    await hook.rerender({ crawl: null });
    expect(hook.result.current).toBe('none');
    expect(resetToHome).not.toHaveBeenCalled();
  });

  it('a crawl seen live in one fixture and ended in another did not end here', async () => {
    mockFixture = 'in-a-crawl';
    const hook = await rendered(live);
    // A later address names another fixture, where the crawl of the same ID has ended.
    mockFixture = 'ended-crawl';
    await hook.rerender({ crawl: ended });
    expect(hook.result.current).toBe('past');
    expect(resetToHome).not.toHaveBeenCalled();
  });
});

describe('the Past crawl of a crawl that is still on', () => {
  it('on top, leads to the crawl itself', async () => {
    mockCrawlData = { crawl: live, members: [] };
    await render(<RealPastCrawl crawlId="c1" />);
    expect(screen.getByText(/^redirect .*\/crawl\/\[crawlId\]\/map/)).toBeTruthy();
  });

  it('beneath another screen, shows nothing and redirects nowhere', async () => {
    mockIsFocused = false;
    mockCrawlData = { crawl: live, members: [] };
    await render(
      <>
        <RealPastCrawl crawlId="c1" />
        <Text>end</Text>
      </>,
    );
    expect(screen.queryByText(/^redirect /)).toBeNull();
    expect(screen.queryByText('Ended')).toBeNull();
  });
});
