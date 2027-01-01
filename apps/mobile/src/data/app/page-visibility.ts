// The web on touch devices only (phones and tablets): whether the page is hidden. There the
// browser freezes a tab soon after it goes to the background (Safari on an iPhone at once), and
// a frozen tab runs nothing: it cannot be told that a newer tab took the data, and never lets
// go of its files. So on those devices a tab lets go of the data when it is hidden and takes it
// back when it is shown (app-data.ts). A desktop browser keeps its background tabs running, and
// two windows side by side are both in use: nothing of this applies there.

import { isWeb } from '@/theme/platform';

export type PageVisibility = {
  isHidden(): boolean;
  // Called inside the browser's own event, so that what must happen before the tab is frozen
  // can start there. Also called when nothing changed: ask isHidden().
  onChange(listener: () => void): () => void;
};

// The parts of the page that are used here.
type EventSource = { addEventListener(type: string, listener: () => void): void };
type PageDocument = EventSource & { readonly visibilityState: string };
type PageWindow = EventSource;

// Hidden: the document says so, or the page is on its way out (`pagehide`: it is being left,
// or kept aside by the browser to come back to) and has not come back (`pageshow`).
export function createPageVisibility(doc: PageDocument, win: PageWindow): PageVisibility {
  let isLeft = false;
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  doc.addEventListener('visibilitychange', () => {
    // A page that says it is visible is there, whether or not the browser said it came back.
    if (doc.visibilityState === 'visible') isLeft = false;
    tell();
  });
  win.addEventListener('pagehide', () => {
    isLeft = true;
    tell();
  });
  win.addEventListener('pageshow', () => {
    isLeft = false;
    tell();
  });
  return {
    isHidden: () => isLeft || doc.visibilityState === 'hidden',
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type TouchScope = { matchMedia?: (query: string) => { matches: boolean } };

// A phone or a tablet: touch is its main way of pointing. A laptop with a touch screen points
// with its trackpad first, and stays a desktop here.
export function isTouchDevice(scope: TouchScope): boolean {
  try {
    return scope.matchMedia?.('(pointer: coarse)').matches === true;
  } catch {
    return false;
  }
}

// The page's own; null where the rule does not apply: the phones' apps, a desktop browser.
// Asked once, when the page starts.
export function browserPageVisibility(): PageVisibility | null {
  if (!isWeb) return null;
  const scope = globalThis as TouchScope & { document?: PageDocument } & Partial<PageWindow>;
  const doc = scope.document;
  if (!doc || typeof scope.addEventListener !== 'function') return null;
  if (!isTouchDevice(scope)) return null;
  return createPageVisibility(doc, scope as PageWindow);
}
