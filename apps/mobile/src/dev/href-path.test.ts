import { hrefPath } from './href-path';
import { screenList } from './screen-list';

describe('hrefPath', () => {
  it('puts params that fill a segment into the path and the rest into the query', () => {
    expect(
      hrefPath({
        pathname: '/crawl/[crawlId]/invite',
        params: { crawlId: 'friday-night', signedIn: '1' },
      }),
    ).toBe('/crawl/friday-night/invite?signedIn=1');
  });

  it('passes a string through', () => {
    expect(hrefPath('/sign-in')).toBe('/sign-in');
  });

  it('fills two segments', () => {
    expect(
      hrefPath({
        pathname: '/crawl/[crawlId]/stop/[stopId]',
        params: { crawlId: 'friday-night', stopId: 'bar-1' },
      }),
    ).toBe('/crawl/friday-night/stop/bar-1');
  });

  it('throws and names the segment when a [segment] has no param', () => {
    expect(() =>
      hrefPath({ pathname: '/crawl/[crawlId]/stop/[stopId]', params: { crawlId: 'a' } } as never),
    ).toThrow(/\[stopId\]/);
    expect(() => hrefPath({ pathname: '/crawl/[crawlId]/invite' } as never)).toThrow(/\[crawlId\]/);
  });

  it('throws when a [segment] param is null', () => {
    expect(() =>
      hrefPath({ pathname: '/crawl/[crawlId]/invite', params: { crawlId: null } } as never),
    ).toThrow(/\[crawlId\]/);
  });

  it.each(screenList.map((entry) => [entry.title, entry.href] as const))(
    'gives a plain path for %s',
    (_title, href) => {
      const path = hrefPath(href);
      expect(path.startsWith('/')).toBe(true);
      expect(path).not.toContain('[');
    },
  );
});
