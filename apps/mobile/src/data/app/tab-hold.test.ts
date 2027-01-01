import { createLocksTabHold, FILES_LOCK, type Held, TAB_LOCK } from './tab-hold';
import { createFakeBrowser } from './testing/fake-locks';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(
    () => (done = true),
    () => (done = true),
  );
  await tick();
  return done;
}

function twoTabs() {
  const browser = createFakeBrowser();
  const tabA = browser.tab();
  const tabB = browser.tab();
  return { browser, tabA, tabB, a: createLocksTabHold(tabA), b: createLocksTabHold(tabB) };
}

test('the only tab takes the data at once', async () => {
  const { browser, tabA, a } = twoTabs();
  const held = await a.take();
  expect(held).not.toBeNull();
  expect(browser.holderOf(TAB_LOCK)).toBe(tabA);
  expect(browser.holderOf(FILES_LOCK)).toBe(tabA);
  expect(await settled(held!.lost)).toBe(false);
});

test('a newer tab takes the data: the older one is told, and the newer waits for its release', async () => {
  const { browser, tabA, tabB, a, b } = twoTabs();
  const heldA = (await a.take())!;
  const taking = b.take();
  expect(await settled(heldA.lost)).toBe(true);
  // The older tab still has its database open: the newer one does not open yet.
  expect(await settled(taking)).toBe(false);
  expect(browser.holderOf(TAB_LOCK)).toBe(tabB);
  expect(browser.holderOf(FILES_LOCK)).toBe(tabA);

  heldA.release();
  const heldB = await taking;
  expect(heldB).not.toBeNull();
  expect(browser.holderOf(FILES_LOCK)).toBe(tabB);
  expect(await settled(heldB!.lost)).toBe(false);
});

test('taking it back makes the other tab the one that lost', async () => {
  const { a, b } = twoTabs();
  const heldA = (await a.take())!;
  const takingB = b.take();
  await heldA.lost;
  heldA.release();
  const heldB = (await takingB)!;

  const takingA = a.take();
  await heldB.lost;
  heldB.release();
  const again = await takingA;
  expect(again).not.toBeNull();
  expect(await settled(again!.lost)).toBe(false);
});

test('a tab that loses while it waits for the files gets nothing and holds nothing', async () => {
  const browser = createFakeBrowser();
  const tabs = [browser.tab(), browser.tab(), browser.tab()];
  const [a, b, c] = tabs.map(createLocksTabHold);
  const heldA = (await a!.take())!;
  const takingB = b!.take();
  await heldA.lost;
  // The third tab opens before the first has closed its database.
  const takingC = c!.take();
  expect(await takingB).toBeNull();

  heldA.release();
  const heldC = await takingC;
  expect(heldC).not.toBeNull();
  expect(browser.holderOf(TAB_LOCK)).toBe(tabs[2]);
  expect(browser.holderOf(FILES_LOCK)).toBe(tabs[2]);
});

test('a closed tab lets go by itself', async () => {
  const { tabA, a, b } = twoTabs();
  await a.take();
  const taking = b.take();
  await tick();
  // Closed without closing its database first, as a tab is.
  tabA.close();
  expect(await taking).not.toBeNull();
});

test('whenFree waits for the tab that has the data to be closed, and holds nothing itself', async () => {
  const { browser, tabA, tabB, a, b } = twoTabs();
  const heldA = (await a.take())!;
  const takingB = b.take();
  await heldA.lost;
  heldA.release();
  await takingB;

  const free = a.whenFree(new AbortController().signal);
  expect(await settled(free)).toBe(false);
  tabB.close();
  await free;
  await tick();
  expect(browser.holderOf(TAB_LOCK)).toBeNull();
  // And the tab that waited can take the data again.
  expect(await a.take()).not.toBeNull();
  expect(browser.holderOf(TAB_LOCK)).toBe(tabA);
});

test('whenFree gives up when it is aborted', async () => {
  const { a, b } = twoTabs();
  await b.take();
  const stop = new AbortController();
  const free = a.whenFree(stop.signal);
  stop.abort();
  await expect(free).rejects.toMatchObject({ name: 'AbortError' });
});

test('release lets a waiting tab in, and a second release does nothing', async () => {
  const { browser, a, b } = twoTabs();
  const heldA = (await a.take())!;
  heldA.release();
  heldA.release();
  await tick();
  expect(browser.holderOf(TAB_LOCK)).toBeNull();
  expect(browser.holderOf(FILES_LOCK)).toBeNull();
  const heldB: Held | null = await b.take();
  expect(heldB).not.toBeNull();
});

test('a tab whose data is taken before the browser called it back gets nothing', async () => {
  const { a, b } = twoTabs();
  // Both in the same turn: the second steals before the first was called back.
  const takingA = a.take();
  const takingB = b.take();
  expect(await takingA).toBeNull();
  expect(await takingB).not.toBeNull();
});

test('a browser that refuses the request makes take reject', async () => {
  const hold = createLocksTabHold({
    request: () => Promise.reject(new Error('SecurityError')),
  });
  await expect(hold.take()).rejects.toThrow('SecurityError');
});

test('a tab that takes the data only if it is free gets it when no tab has it', async () => {
  const { browser, tabA, a } = twoTabs();
  const held = await a.take({ onlyIfFree: true });
  expect(held).not.toBeNull();
  expect(browser.holderOf(TAB_LOCK)).toBe(tabA);
  expect(browser.holderOf(FILES_LOCK)).toBe(tabA);
});

test('a tab that takes the data only if it is free leaves the tab that has it alone', async () => {
  const { browser, tabA, a, b } = twoTabs();
  const heldA = (await a.take())!;
  expect(await b.take({ onlyIfFree: true })).toBeNull();
  expect(await settled(heldA.lost)).toBe(false);
  expect(browser.holderOf(TAB_LOCK)).toBe(tabA);
  expect(browser.holderOf(FILES_LOCK)).toBe(tabA);
});

test('data that was taken only because it was free is lost to a newer tab like any other', async () => {
  const { browser, tabB, a, b } = twoTabs();
  const heldA = (await a.take({ onlyIfFree: true }))!;
  const taking = b.take();
  expect(await settled(heldA.lost)).toBe(true);
  heldA.release();
  expect(await taking).not.toBeNull();
  expect(browser.holderOf(FILES_LOCK)).toBe(tabB);
});

test('when the files cannot be asked for, the tab does not keep the data', async () => {
  const browser = createFakeBrowser();
  const tab = browser.tab();
  const hold = createLocksTabHold({
    request: (name, options, callback) =>
      name === FILES_LOCK
        ? Promise.reject(new Error('The browser said no'))
        : tab.request(name, options, callback),
  });
  await expect(hold.take()).rejects.toThrow('The browser said no');
  await tick();
  expect(browser.holderOf(TAB_LOCK)).toBeNull();
});

// Giving a taking up: for a tab whose page is hidden while it takes (touch devices).
describe('a taking that is given up', () => {
  test('given up before it began, it asks the browser nothing: the tab that has the data keeps it', async () => {
    const { browser, tabA, a, b } = twoTabs();
    const heldA = (await a.take())!;
    const stop = new AbortController();
    stop.abort();
    expect(await b.take({ signal: stop.signal })).toBeNull();
    expect(await settled(heldA.lost)).toBe(false);
    expect(browser.holderOf(TAB_LOCK)).toBe(tabA);
  });

  test('given up while it waits for the files, it answers null and keeps neither lock, then or later', async () => {
    const { browser, tabA, a, b } = twoTabs();
    const heldA = (await a.take())!;
    const stop = new AbortController();
    const taking = b.take({ signal: stop.signal });
    await heldA.lost;
    await tick();
    stop.abort();
    expect(await taking).toBeNull();
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
    // The older tab lets go at last: the files go to nobody.
    heldA.release();
    await tick();
    expect(browser.holderOf(FILES_LOCK)).toBeNull();
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
    // And the data can be taken again.
    expect(await a.take()).not.toBeNull();
    expect(browser.holderOf(FILES_LOCK)).toBe(tabA);
  });

  test('given up in the moment the browser gives the tab its lock, it keeps nothing', async () => {
    const { browser, b } = twoTabs();
    const stop = new AbortController();
    const taking = b.take({ signal: stop.signal });
    // Before the browser has called back.
    stop.abort();
    expect(await taking).toBeNull();
    await tick();
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
    expect(browser.holderOf(FILES_LOCK)).toBeNull();
  });

  test('given up when it would only take free data, the same', async () => {
    const { browser, a, b } = twoTabs();
    const heldA = (await a.take())!;
    heldA.release();
    await tick();
    const stop = new AbortController();
    const taking = b.take({ onlyIfFree: true, signal: stop.signal });
    stop.abort();
    expect(await taking).toBeNull();
    await tick();
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
    expect(browser.holderOf(FILES_LOCK)).toBeNull();
  });

  test('a signal that is aborted after the answer changes nothing', async () => {
    const { browser, tabB, b } = twoTabs();
    const stop = new AbortController();
    const held = (await b.take({ signal: stop.signal }))!;
    stop.abort();
    await tick();
    expect(browser.holderOf(TAB_LOCK)).toBe(tabB);
    expect(browser.holderOf(FILES_LOCK)).toBe(tabB);
    expect(await settled(held.lost)).toBe(false);
  });
});
