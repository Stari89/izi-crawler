import { router } from 'expo-router';
import { ScrollView } from 'react-native';

import { CrawlLists } from '@/components/CrawlLists';
import { HomeCard } from '@/components/HomeCard';
import { ACTIVE_CRAWL_ID, crawls, findCrawl } from '@/sample';

const active = findCrawl(ACTIVE_CRAWL_ID);
const toRow = (crawl: (typeof crawls)[number]) => ({
  id: crawl.id,
  name: crawl.name,
  line: crawl.nextLine,
});
const planned = crawls.filter((crawl) => crawl.status === 'planned').map(toRow);
const past = crawls.filter((crawl) => crawl.status === 'ended').map(toRow);

export default function CrawlsScreen() {
  return (
    <ScrollView contentContainerClassName="gap-5 px-5 pb-6 pt-2">
      {active ? (
        <HomeCard
          state="active"
          name={active.name}
          line={active.crewLine}
          onBack={() =>
            router.push({ pathname: '/crawl/[crawlId]/map', params: { crawlId: active.id } })
          }
        />
      ) : (
        <HomeCard
          state="idle"
          onStart={() =>
            router.push({
              pathname: '/crawl/[crawlId]/location',
              params: { crawlId: ACTIVE_CRAWL_ID },
            })
          }
        />
      )}
      <CrawlLists
        planned={planned}
        past={past}
        onOpenPlanned={(crawlId) =>
          router.push({ pathname: '/crawl/[crawlId]/planned', params: { crawlId } })
        }
        onOpenPast={(crawlId) =>
          router.push({ pathname: '/crawl/[crawlId]/past', params: { crawlId } })
        }
      />
    </ScrollView>
  );
}
