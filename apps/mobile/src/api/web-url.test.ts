import { resolveWebUrl } from './web-url';

const DEV = 'http://192.168.1.5:3000';

it("is the page's own origin in a browser, whatever else is set", () => {
  expect(resolveWebUrl('https://set.example', DEV, 'https://staging.example.org')).toBe(
    'https://staging.example.org',
  );
});

it('is EXPO_PUBLIC_WEB_URL on the phones when it is set, without a trailing slash', () => {
  expect(resolveWebUrl('https://web.example.org/', 'https://api.example.org')).toBe(
    'https://web.example.org',
  );
});

it("is the API's address without its leading api.", () => {
  expect(resolveWebUrl(undefined, 'https://api.staging.example.org')).toBe(
    'https://staging.example.org',
  );
  expect(resolveWebUrl('', 'https://API.beta.example.org/')).toBe('https://beta.example.org');
});

it("is the dev server on the API's host when that is a developer's machine", () => {
  expect(resolveWebUrl(undefined, DEV)).toBe('http://192.168.1.5:8081');
  expect(resolveWebUrl(undefined, 'http://devbox:3000')).toBe('http://devbox:8081');
  expect(resolveWebUrl(undefined, 'http://[::1]:3000')).toBe('http://[::1]:8081');
});

it('is undefined when nothing says where the web app is', () => {
  expect(resolveWebUrl(undefined, undefined)).toBeUndefined();
  expect(resolveWebUrl(undefined, 'https://backend.example.org')).toBeUndefined();
  expect(resolveWebUrl(undefined, 'not an address')).toBeUndefined();
});
