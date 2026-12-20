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

  describe('on the web', () => {
    it.each([
      ['localhost', 'http://localhost:3000'],
      ['127.0.0.1', 'http://127.0.0.1:3000'],
      ['10.0.0.5', 'http://10.0.0.5:3000'],
      ['[::1]', 'http://[::1]:3000'],
    ])('calls port 3000 on %s', (hostname, expected) => {
      expect(resolveApiUrl(undefined, undefined, hostname)).toBe(expected);
    });

    it('calls api.<host> on any other hostname', () => {
      expect(resolveApiUrl(undefined, undefined, 'staging.izi-crawler.dko.si')).toBe(
        'https://api.staging.izi-crawler.dko.si',
      );
    });

    it('lets EXPO_PUBLIC_API_URL win over the hostname', () => {
      expect(resolveApiUrl('https://api.example.test', undefined, 'beta.izi-crawler.dko.si')).toBe(
        'https://api.example.test',
      );
    });

    it('lets the hostname win over the dev host URI', () => {
      expect(resolveApiUrl(undefined, '10.0.0.5:8081', 'beta.izi-crawler.dko.si')).toBe(
        'https://api.beta.izi-crawler.dko.si',
      );
    });

    it('ignores an empty hostname', () => {
      expect(resolveApiUrl(undefined, '10.0.0.5:8081', '')).toBe('http://10.0.0.5:3000');
    });
  });
});
