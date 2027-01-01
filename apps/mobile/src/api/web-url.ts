const DEV_WEB_PORT = 8081;

/**
 * The address of the web app, for the join link someone shares. In a browser it is the page's own
 * origin. On the phones: EXPO_PUBLIC_WEB_URL when set; else the API's address without its leading
 * `api.` (`api.<host>` serves the API of the web app at `<host>`); else, when the API is on a
 * developer's machine (a plain name without dots or an IP address), the dev server on that machine.
 * Undefined when nothing says where the web app is.
 */
export function resolveWebUrl(
  envUrl: string | undefined,
  apiUrl: string | undefined,
  webOrigin?: string,
): string | undefined {
  if (webOrigin) return webOrigin.replace(/\/+$/, '');
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const match = /^(https?):\/\/(\[[^\]]+\]|[^/:?#]+)/i.exec(apiUrl ?? '');
  if (!match) return undefined;
  const protocol = match[1]!.toLowerCase();
  const host = match[2]!;
  if (/^api\../i.test(host)) return `${protocol}://${host.slice(4)}`;
  const isLocal = !host.includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[');
  return isLocal ? `http://${host}:${DEV_WEB_PORT}` : undefined;
}
