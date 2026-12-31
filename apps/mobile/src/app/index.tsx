import { Redirect } from 'expo-router';
import { useEffect } from 'react';

import { activeCrawl, useCrawls } from '@/data/crawls';
import { openCrawl } from '@/navigation/start-crawl';

// The app opens on Crawls and asks nothing first. While the person is in a crawl it opens
// straight to that crawl, with Crawls beneath it.
export default function IndexScreen() {
  const crawls = useCrawls();
  const active = crawls && activeCrawl(crawls);
  const activeId = active?.id;

  useEffect(() => {
    if (activeId !== undefined) openCrawl(activeId);
  }, [activeId]);

  // Nothing until the crawls are read, and while the crawl opens.
  if (crawls === undefined || active) return null;
  return <Redirect href="/crawls" />;
}
