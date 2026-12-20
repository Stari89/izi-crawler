const DEV_API_PORT = 3000;

/**
 * The API base URL. EXPO_PUBLIC_API_URL wins when set (staging and beta builds set it in eas.json).
 * In development it falls back to the dev server's host, which is the developer's PC, so the phone
 * reaches the local API without anyone looking up the PC's LAN address.
 */
export function resolveApiUrl(
  envUrl: string | undefined,
  devHostUri: string | undefined,
): string | undefined {
  if (envUrl) return envUrl;
  if (!devHostUri) return undefined;
  const host = devHostUri
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .replace(/:\d+$/, '');
  return host ? `http://${host}:${DEV_API_PORT}` : undefined;
}

/**
 * The host the dev server runs on: the one Expo reports to the phones, or on the web, where Expo
 * reports none, the host the page was loaded from (the dev server serves the page).
 */
export function devHostUri(
  expoHostUri: string | undefined,
  web: boolean,
  pageHost: string | undefined,
): string | undefined {
  return expoHostUri ?? (web ? pageHost : undefined);
}
