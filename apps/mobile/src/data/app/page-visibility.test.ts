import { createPageVisibility, isTouchDevice } from './page-visibility';

// A page's document and window, as far as page-visibility.ts uses them.
function fakeDom() {
  const listeners = new Map<string, Set<() => void>>();
  const source = {
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
  };
  const doc = { ...source, visibilityState: 'visible' };
  const fire = (type: string) => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener();
  };
  return { doc, win: source, fire };
}

describe('createPageVisibility', () => {
  it('follows the document, and tells inside the event', () => {
    const { doc, win, fire } = fakeDom();
    const page = createPageVisibility(doc, win);
    const seen: boolean[] = [];
    page.onChange(() => seen.push(page.isHidden()));
    expect(page.isHidden()).toBe(false);

    doc.visibilityState = 'hidden';
    fire('visibilitychange');
    expect(seen).toEqual([true]);
    doc.visibilityState = 'visible';
    fire('visibilitychange');
    expect(seen).toEqual([true, false]);
  });

  it('a page that is being left is hidden, whatever the document says, until it is shown again', () => {
    const { doc, win, fire } = fakeDom();
    const page = createPageVisibility(doc, win);
    const seen: boolean[] = [];
    page.onChange(() => seen.push(page.isHidden()));

    fire('pagehide');
    expect(seen).toEqual([true]);
    expect(page.isHidden()).toBe(true);
    // The browser kept the page aside and comes back to it.
    fire('pageshow');
    expect(seen).toEqual([true, false]);
    expect(page.isHidden()).toBe(false);
  });

  it('a page that was left and then says it is visible is shown, with no word that it came back', () => {
    const { doc, win, fire } = fakeDom();
    const page = createPageVisibility(doc, win);
    fire('pagehide');
    expect(page.isHidden()).toBe(true);
    const seen: boolean[] = [];
    page.onChange(() => seen.push(page.isHidden()));
    fire('visibilitychange');
    expect(seen).toEqual([false]);
  });

  it('a page hidden from its start says so', () => {
    const { doc, win } = fakeDom();
    doc.visibilityState = 'hidden';
    expect(createPageVisibility(doc, win).isHidden()).toBe(true);
  });

  it('a listener that was taken away is not called', () => {
    const { doc, win, fire } = fakeDom();
    const page = createPageVisibility(doc, win);
    let calls = 0;
    const off = page.onChange(() => (calls += 1));
    off();
    fire('visibilitychange');
    expect(calls).toBe(0);
  });
});

describe('isTouchDevice', () => {
  const coarse = (matches: boolean) => (query: string) => ({
    matches: query === '(pointer: coarse)' && matches,
  });

  it('a phone or a tablet: touch is the main way of pointing', () => {
    expect(isTouchDevice({ matchMedia: coarse(true) })).toBe(true);
  });

  it('a desktop, and a laptop with a touch screen, point with something finer', () => {
    expect(isTouchDevice({ matchMedia: coarse(false) })).toBe(false);
  });

  it('a page that cannot tell is a desktop', () => {
    expect(isTouchDevice({})).toBe(false);
    expect(
      isTouchDevice({
        matchMedia: () => {
          throw new Error('no media queries');
        },
      }),
    ).toBe(false);
  });
});
