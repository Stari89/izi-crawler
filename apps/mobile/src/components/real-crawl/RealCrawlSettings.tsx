import { Redirect, Stack } from 'expo-router';
import { Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { ActionRow } from '@/components/SettingsRows';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { crawlTitle, useCrawl } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { CannotDiscardError, discard } from '@/data/outbox/outbox';
import { resetToHome } from '@/navigation/go-home';
import { colors } from '@/theme/tokens';

// Crawl settings of a crawl from the device's database: the name, which cannot be changed yet,
// and "Discard" for a crawl whose start has not been sent. "End the crawl" comes with feature 1,
// slice 6, in the same group.
export function RealCrawlSettings({ crawlId }: { crawlId: string }) {
  const database = useDatabase();
  const data = useCrawl(crawlId);
  // From the press on "Discard" until Crawls has replaced this screen.
  const [isLeaving, setIsLeaving] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined) return blank;
  // The discarded crawl is gone a moment before this screen is.
  if (data === null) return isLeaving ? blank : <NotFound what="Crawl" />;
  const { crawl } = data;
  if (crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  // An ended crawl has no settings: Crawls lists it.
  if (crawl.endedAt !== null) return <Redirect href="/crawls" />;

  const { startActionId } = crawl;
  const onDiscard = async (actionId: string) => {
    if (isLeaving) return;
    setIsLeaving(true);
    setSaid(null);
    try {
      await discard(database, actionId);
      resetToHome();
    } catch (error) {
      setIsLeaving(false);
      setSaid(
        error instanceof CannotDiscardError
          ? 'The crawl is already on its way to the server and cannot be discarded.'
          : `Could not discard the crawl: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <TextField
        label="Name"
        accessibilityLabel="Name"
        value={crawlTitle(crawl)}
        editable={false}
      />
      {crawl.sendState === 'waiting' && startActionId !== null && (
        <>
          <Text variant="label" style={{ marginTop: 6 }}>
            The crawl
          </Text>
          <CardRows>
            <ActionRow
              plain
              title="Discard"
              note={
                crawl.startOnItsWay
                  ? 'A try to send it has gone out. It can be discarded only once the server has answered.'
                  : 'Not sent yet. Discarding removes the crawl from this device.'
              }
              icon={<Trash2 size={18} color={colors.mutedForeground} />}
              disabled={isLeaving || crawl.startOnItsWay}
              onPress={() => void onDiscard(startActionId)}
            />
          </CardRows>
        </>
      )}
      {said !== null && <Text variant="muted">{said}</Text>}
    </FormScreen>
  );
}
