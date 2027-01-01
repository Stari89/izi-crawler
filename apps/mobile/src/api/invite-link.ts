// The scheme of the app's own links (`scheme` in app.config.ts; a test keeps the two equal).
export const APP_SCHEME = 'izicrawler';

// Both lead to the route /join/[code]. The web link works for someone without the app; the
// app's own opens an installed app.
export const webInviteLink = (webUrl: string, code: string) => `${webUrl}/join/${code}`;
export const appInviteLink = (code: string) => `${APP_SCHEME}://join/${code}`;
