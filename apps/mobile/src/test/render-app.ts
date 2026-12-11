import path from 'node:path';

import type { Href } from 'expo-router';
import { renderRouter, type RenderRouterResult } from 'expo-router/testing-library';

// Renders the real route tree in src/app, like the app does.
export function renderApp(initialUrl = '/'): Promise<RenderRouterResult> {
  return renderRouter(path.join(__dirname, '..', 'app'), { initialUrl });
}

// Fills the params of a typed href into its pathname; params the pathname has no slot for
// become the query string.
export function hrefToUrl(href: Href): string {
  if (typeof href === 'string') return href;
  const params: Record<string, unknown> = { ...('params' in href ? href.params : undefined) };
  const pathname = href.pathname.replace(/\[(?:\.\.\.)?(\w+)\]/g, (_, name: string) => {
    const value = params[name];
    delete params[name];
    return encodeURIComponent(String(value));
  });
  const query = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)]),
  ).toString();
  return query ? `${pathname}?${query}` : pathname;
}
