import { resolveApiUrl } from './api-url';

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
