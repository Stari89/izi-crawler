import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { InviteCard } from '@/components/InviteCard';
import { askLine, cancelLine, NEEDS_CONNECTION, waitingLine } from '@/components/join-lines';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useAppData } from '@/data/app/AppDataProvider';
import { useDatabase } from '@/data/DatabaseProvider';
import { askToJoin, cancelJoinRequest, useMyJoinRequest } from '@/data/join-requests';
import { useOffline } from '@/data/online';
import { useLivePull } from '@/data/sync/use-live-pull';
import { resetToHome } from '@/navigation/go-home';
import { openCrawl } from '@/navigation/start-crawl';
import { colors, fonts } from '@/theme/tokens';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// "Waiting to be let in": the person's own request, from the device's copy of their feed. While
// it waits the screen asks for news every few seconds, and when the person is let in it opens
// the crawl with no tap. It also says when the request was declined, and when the crawl ended
// first. Nothing else of the crawl shows here.
export default function WaitingScreen() {
  const database = useDatabase();
  const appData = useAppData();
  const request = useMyJoinRequest();
  const offline = useOffline();
  const [isBusy, setIsBusy] = useState(false);
  const status = request?.status;
  useLivePull(status === 'waiting');
  // What was said is said of the request as it was at the press: it goes when the request
  // changes ("It shows here after the next sync", once it shows).
  const shown = request ? `${request.id} ${request.status}` : null;
  const [saying, setSaying] = useState<{ text: string; about: string | null } | null>(null);
  const setSaid = (text: string | null) => setSaying(text === null ? null : { text, about: shown });
  const said = saying?.about === shown ? saying.text : null;

  // No request (never asked, or cancelled), or one that was answered long ago: Crawls. Let in
  // just now: the crawl, over Crawls.
  const leavesFor =
    request === undefined
      ? null
      : request === null
        ? 'home'
        : status !== 'let-in'
          ? null
          : request.inCrawl
            ? request.crawlId
            : 'home';
  useEffect(() => {
    if (leavesFor === 'home') resetToHome();
    else if (leavesFor !== null) openCrawl(leavesFor);
  }, [leavesFor]);

  if (!request || leavesFor !== null) {
    return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  }

  const card = {
    name: request.crawlName,
    startedAt: request.crawlStartedAt,
    startedByName: request.startedByName,
    memberCount: request.memberCount,
  };

  const run = async (work: () => Promise<string | null>, fault: string) => {
    if (isBusy) return;
    setIsBusy(true);
    setSaid(null);
    try {
      setSaid(await work());
    } catch (error) {
      setSaid(`${fault}: ${message(error)}`);
    }
    setIsBusy(false);
  };

  const onCancel = () =>
    run(
      async () => cancelLine(await cancelJoinRequest(appData, request.id), 'cancel'),
      'Could not cancel the request',
    );
  const onAskAgain = () =>
    run(
      async () => askLine(await askToJoin(appData, database, request.code)),
      'Could not ask to join',
    );

  const line = (text: string) => (
    <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 16, textAlign: 'center' }}>
      {text}
    </Text>
  );
  const note = offline ? NEEDS_CONNECTION : said;

  if (status === 'waiting') {
    return (
      <FormScreen>
        <Stack.Screen options={{ title: 'Waiting to be let in' }} />
        <InviteCard crawl={card} />
        {line(waitingLine(request))}
        <Button
          variant="outline"
          label="Cancel"
          disabled={isBusy || offline}
          onPress={() => void onCancel()}
        />
        {note !== null && (
          <Text variant="muted" style={{ textAlign: 'center' }}>
            {note}
          </Text>
        )}
      </FormScreen>
    );
  }

  if (status === 'declined') {
    // Nothing more is known of the crawl, not even whether it is still on.
    return (
      <FormScreen>
        <Stack.Screen options={{ title: 'Join a crawl' }} />
        <InviteCard crawl={card} label="Crawl" />
        {line('You were not let in')}
        <Button label="Ask again" disabled={isBusy || offline} onPress={() => void onAskAgain()} />
        <Button variant="outline" label="Back to Crawls" onPress={resetToHome} />
        {note !== null && (
          <Text variant="muted" style={{ textAlign: 'center' }}>
            {note}
          </Text>
        )}
      </FormScreen>
    );
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Join a crawl' }} />
      <InviteCard crawl={card} label="Ended" />
      {line('This crawl has ended')}
      <Button variant="outline" label="Back to Crawls" onPress={resetToHome} />
    </FormScreen>
  );
}
