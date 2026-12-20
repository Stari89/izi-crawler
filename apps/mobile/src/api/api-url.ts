const DEV_API_PORT = 3000;

/**
 * The API base URL. EXPO_PUBLIC_API_URL wins when set (staging and beta builds set it in eas.json).
 * In development it falls back to the dev server's host, which is the developer's PC, so the phone
 * reaches the local API without anyone looking up the PC's LAN address.
 * On the web the page's own host comes before that: `localhost`, an IPv4 address or a bracketed IPv6
 * address is a developer's machine (port 3000 on it); any other host, such as staging.izi-crawler.dko.si,
 * has its API at api.<host>.
 */
export function resolveApiUrl(
  envUrl: string | undefined,
  devHostUri: string | undefined,
  webHostname?: string,
): string | undefined {
  if (envUrl) return envUrl;
  if (webHostname) {
    const local =
      webHostname === 'localhost' ||
      /^\d+\.\d+\.\d+\.\d+$/.test(webHostname) ||
      /^\[.*\]$/.test(webHostname);
    return local ? `http://${webHostname}:${DEV_API_PORT}` : `https://api.${webHostname}`;
  }
  if (!devHostUri) return undefined;
  const host = devHostUri
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .replace(/:\d+$/, '');
  return host ? `http://${host}:${DEV_API_PORT}` : undefined;
}
