import { devHostUri, resolveApiUrl } from './api-url';

describe('resolveApiUrl', () => {
  it('prefers EXPO_PUBLIC_API_URL', () => {
    expect(resolveApiUrl('https://api.example.test', '10.0.0.5:8081')).toBe(
      'https://api.example.test',
    );
  });

  it("uses the dev server's host with the API port", () => {
    expect(resolveApiUrl(undefined, '10.0.0.5:8081')).toBe('http://10.0.0.5:3000');
  });

  it('handles a scheme and a path in the host URI', () => {
    expect(resolveApiUrl(undefined, 'exp://10.0.0.5:8081/--/home')).toBe('http://10.0.0.5:3000');
  });

  it('treats an empty env value as unset', () => {
    expect(resolveApiUrl('', '10.0.0.5:8081')).toBe('http://10.0.0.5:3000');
  });

  it('returns undefined with neither', () => {
    expect(resolveApiUrl(undefined, undefined)).toBeUndefined();
  });
});

describe('devHostUri', () => {
  it("is Expo's host URI when it reports one", () => {
    expect(devHostUri('10.0.0.5:8081', false, undefined)).toBe('10.0.0.5:8081');
    expect(devHostUri('10.0.0.5:8081', true, 'localhost:8081')).toBe('10.0.0.5:8081');
  });

  it("is the page's host on the web, which feeds the API address", () => {
    expect(resolveApiUrl(undefined, devHostUri(undefined, true, 'localhost:8081'))).toBe(
      'http://localhost:3000',
    );
  });

  it('is nothing on a phone without a host URI', () => {
    expect(devHostUri(undefined, false, 'localhost:8081')).toBeUndefined();
  });
});
