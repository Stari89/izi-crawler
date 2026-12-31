import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { CrawlIntroCard } from '@/components/CrawlIntroCard';
import { FormScreen } from '@/components/FormScreen';
import { NAME_RULE, NameField } from '@/components/NameField';
import { NotFound } from '@/components/NotFound';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useDatabase } from '@/data/DatabaseProvider';
import { isValidName, setName, useMe } from '@/data/me';
import { findCrawl } from '@/sample';

// "Who are you?" when joining: the crawl, and the name if the person has none yet. The crawl is
// still the sample one; asking to join and being let in come with feature 2.
export default function JoinWhoScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const database = useDatabase();
  const me = useMe();
  // Null until the person types. Once they have, the field stays while the name is saved.
  const [typed, setTyped] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;

  const storedName = me?.name ?? null;
  const asksName = typed !== null || storedName === null;
  const name = typed ?? '';
  const canJoin = me !== undefined && !isSaving && (!asksName || isValidName(name));

  const onJoin = async () => {
    if (!canJoin) return;
    setIsSaving(true);
    setError(null);
    try {
      if (asksName && name.trim() !== storedName) await setName(database, name);
      router.push({ pathname: '/crawl/[crawlId]/location', params: { crawlId: crawl.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setIsSaving(false);
  };

  return (
    <>
      <Stack.Screen options={{ title: asksName ? 'Who are you?' : 'Join the crawl' }} />
      <FormScreen>
        <CrawlIntroCard crawl={crawl} />
        {me !== undefined && asksName && (
          <>
            <NameField
              value={name}
              onChangeText={setTyped}
              onSubmitEditing={() => void onJoin()}
            />
            {name.trim().length > 40 && (
              <Text variant="muted" style={{ fontSize: 12.5 }}>
                {NAME_RULE}
              </Text>
            )}
          </>
        )}
        <Button label="Join" disabled={!canJoin} onPress={() => void onJoin()} />
        {me !== undefined && !asksName && (
          <Text variant="muted" style={{ textAlign: 'center' }}>
            {`You'll join as ${storedName}.`}
          </Text>
        )}
        {error !== null && <Text variant="muted">{`Could not save the name: ${error}`}</Text>}
      </FormScreen>
    </>
  );
}
