import type { Href } from 'expo-router';

// The URL a browser opens for an expo-router href: params that fill a [segment] go into the path, the rest into the query.
export function hrefPath(href: Href): string {
  if (typeof href === 'string') return href;

  const params: Record<string, unknown> = { ...(href.params ?? {}) };
  const path = href.pathname.replace(/\[(?:\.\.\.)?(\w+)\]/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined || value === null)
      throw new Error(`hrefPath: ${href.pathname} has no param for [${name}]`);
    delete params[name];
    return encodeURIComponent(String(value));
  });
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value));
  }
  const queryString = query.toString();
  return queryString ? `${path}?${queryString}` : path;
}
