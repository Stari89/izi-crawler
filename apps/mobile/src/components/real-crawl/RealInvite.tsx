import { Redirect, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { appWebUrl } from '@/api/app-api-url';
import { webInviteLink } from '@/api/invite-link';
import { NotFound } from '@/components/NotFound';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { isIn, useCrawl } from '@/data/crawls';
import { useOffline } from '@/data/online';
import { useLivePull } from '@/data/sync/use-live-pull';
import { shareLink } from '@/lib/share-link';
import { colors, fonts } from '@/theme/tokens';

import { useCrawlHref, useEndedExit } from './use-ended-exit';

// Invite of a crawl from the device's database: the code whoever wants to join types, and the
// join link to share (the web's, which also works for someone without the app). The QR comes
// with its slice. A crawl that has ended, or that the person left, has no invite.
export function RealInvite({ crawlId }: { crawlId: string }) {
  const insets = useSafeAreaInsets();
  const data = useCrawl(crawlId);
  const offline = useOffline();
  const endedExit = useEndedExit(data === null ? null : data?.crawl);
  const pastHref = useCrawlHref(crawlId, 'past');
  useLivePull(data != null && isIn(data.crawl));
  const [said, setSaid] = useState<string | null>(null);
  // Where the web app is. A build that cannot tell has no link to share, only the code.
  const webUrl = appWebUrl();

  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined) return blank;
  // The crawl closed just now (it ended, the person left it or was removed from it): the screen
  // is leaving for Crawls. Opened when it was over already: its Past crawl.
  if (endedExit === 'blank') return blank;
  if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  if (endedExit === 'past') return <Redirect href={pastHref} />;

  const { crawl, details } = data;
  const code = details?.inviteCode ?? null;
  // The code is made by the server. A start that is still in the outbox has not reached it.
  const isUnsent = crawl.sendState === 'waiting' && crawl.startActionId !== null;

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingHorizontal: 18,
        paddingTop: 12,
        paddingBottom: 22 + insets.bottom,
        gap: 12,
      }}
    >
      <Stack.Screen options={{ title: 'Invite' }} />
      <Text variant="label">Join the crawl</Text>
      {code === null ? (
        <Card>
          <Text variant="muted" style={{ textAlign: 'center', paddingVertical: 10 }}>
            {isUnsent || offline
              ? 'The invite appears when you are back online.'
              : 'Getting the invite...'}
          </Text>
        </Card>
      ) : (
        <>
          <Card>
            <Text
              selectable
              accessibilityLabel={`Invite code ${code.split('').join(' ')}`}
              style={{
                fontFamily: fonts.label,
                fontSize: 26,
                letterSpacing: 6,
                textAlign: 'center',
                paddingLeft: 6,
                marginVertical: 14,
              }}
            >
              {code}
            </Text>
            {webUrl !== undefined && (
              <Button
                label="Share join link"
                onPress={() => {
                  setSaid(null);
                  void shareLink(webInviteLink(webUrl, code)).then((outcome) => {
                    if (outcome === 'copied') setSaid('Link copied');
                    else if (outcome === 'failed') setSaid('Could not share the link.');
                  });
                }}
              />
            )}
            {said !== null && (
              <Text variant="muted" style={{ textAlign: 'center', marginTop: 10 }}>
                {said}
              </Text>
            )}
          </Card>
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            {details?.letsIn === 'members'
              ? 'Whoever uses this code asks to join, and anyone in the crawl can let them in.'
              : 'Whoever uses this code asks to join, and an admin lets them in.'}
          </Text>
        </>
      )}
    </ScrollView>
  );
}
