import { router } from 'expo-router';
import { CalendarClock, KeyRound, Play } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';

import { Sheet } from '@/components/Sheet';
import { SheetRow } from '@/components/ui/sheet-row';
import { Text } from '@/components/ui/text';
import { activeCrawl, useCrawls } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { useMyJoinRequest } from '@/data/join-requests';
import { useMe } from '@/data/me';
import { startCrawlFlow } from '@/navigation/start-crawl';

// Each choice replaces the sheet.
export default function NewScreen() {
  const database = useDatabase();
  const me = useMe();
  const crawls = useCrawls();
  // A person is in one crawl at a time: while in one, neither starting nor joining is offered.
  const isInCrawl = crawls !== undefined && activeCrawl(crawls) !== null;
  // One request at a time too: while one waits, the person cancels it first (on Crawls).
  const request = useMyJoinRequest();
  const isWaiting = !isInCrawl && request?.status === 'waiting';
  const isOff = isInCrawl || isWaiting;
  const why = isInCrawl ? 'You are in a crawl' : isWaiting ? 'You asked to join a crawl' : null;
  // Until the name, the crawls and the request are read, nothing says what "Start a crawl" leads
  // to. The rows are drawn before that, so a press can come first: it is kept, and acted on when
  // the answers are there. A press that did nothing would look like a broken button.
  const isRead = me !== undefined && crawls !== undefined && request !== undefined;
  const hasName = Boolean(me?.name);
  const [isAsked, setIsAsked] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const isStarting = useRef(false);
  // What was read says it is not offered after all: the press is dropped, not kept for later.
  if (isAsked && isRead && isOff) setIsAsked(false);

  useEffect(() => {
    if (!isAsked || !isRead || isOff || isStarting.current) return;
    isStarting.current = true;
    void (async () => {
      try {
        // After a start that went well the sheet is on its way out: the press stays taken, so
        // that one more in that moment starts nothing.
        await startCrawlFlow(database, hasName, 'replace');
      } catch (error) {
        isStarting.current = false;
        setIsAsked(false);
        setSaid(
          `Could not start the crawl: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    })();
  }, [isAsked, isRead, isOff, database, hasName]);

  const onStart = () => {
    if (isAsked) return;
    setSaid(null);
    setIsAsked(true);
  };
  return (
    <Sheet label="Start or join a crawl">
      <SheetRow
        primary
        icon={Play}
        title="Start a crawl"
        subtitle={why ?? 'Right now, one tap'}
        disabled={isOff}
        onPress={onStart}
      />
      {said !== null && <Text variant="muted">{said}</Text>}
      <SheetRow
        icon={CalendarClock}
        title="Plan a crawl"
        subtitle="Pick a date and a route"
        onPress={() => router.replace('/crawl/plan')}
      />
      <SheetRow
        icon={KeyRound}
        title="Join a crawl"
        subtitle={why ?? 'Type the code from an invite'}
        disabled={isOff}
        onPress={() => router.replace('/join')}
      />
    </Sheet>
  );
}
