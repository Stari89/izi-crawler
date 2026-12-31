// The web only. A browser may delete a site's data after a while without visits, and with it an
// identity that has no account and anything not sent yet. The site can ask the browser to keep
// its data ("persistent storage"). Chromium answers by its own rules without asking the person,
// Firefox asks the person, Safari decides by itself.
// The phones have no such thing: an app's data stays until the app is removed.

type SiteStorage = { persist?(): Promise<boolean>; persisted?(): Promise<boolean> };

function siteStorage(): SiteStorage | undefined {
  return (globalThis as { navigator?: { storage?: SiteStorage } }).navigator?.storage;
}

// 'kept': the browser will not delete the data by itself. 'not-kept': it may.
// 'unsupported': there is nothing to ask (the phones, an old browser).
export type SiteDataState = 'kept' | 'not-kept' | 'unsupported';

// Asks the browser to keep the site's data. Call it straight from a press, before anything is
// awaited: a browser that asks the person may only do so then. Never rejects.
export async function keepSiteData(storage = siteStorage()): Promise<SiteDataState> {
  if (typeof storage?.persist !== 'function') return 'unsupported';
  try {
    return (await storage.persist()) ? 'kept' : 'not-kept';
  } catch {
    return 'not-kept';
  }
}

// Whether the browser keeps the data now, without asking for anything. Never rejects.
export async function siteDataState(storage = siteStorage()): Promise<SiteDataState> {
  if (typeof storage?.persisted !== 'function') return 'unsupported';
  try {
    return (await storage.persisted()) ? 'kept' : 'not-kept';
  } catch {
    return 'not-kept';
  }
}
