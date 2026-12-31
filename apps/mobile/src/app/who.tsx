import { Stack } from 'expo-router';
import { useState } from 'react';

import { FormScreen } from '@/components/FormScreen';
import { NAME_RULE, NameField } from '@/components/NameField';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useDatabase } from '@/data/DatabaseProvider';
import { isValidName, setName, useMe } from '@/data/me';
import { openStartedCrawl } from '@/navigation/start-crawl';

// "Who are you?" when starting a crawl: asked once, the first time. There is no crawl to show.
// The name is saved on the device, the crawl is started there, and both are sent when there is a
// connection.
export default function WhoScreen() {
  const database = useDatabase();
  const me = useMe();
  // Null until the person types: the stored name shows, if there is one.
  const [typed, setTyped] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = typed ?? me?.name ?? '';
  const isValid = isValidName(name);

  const onContinue = async () => {
    // Before the stored name is known, a press would save it once more.
    if (!isValid || isSaving || me === undefined) return;
    setIsSaving(true);
    setError(null);
    try {
      if (name.trim() !== me?.name) await setName(database, name);
      // The crawl opens with only Crawls beneath it: this screen is gone.
      await openStartedCrawl(database);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setIsSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Who are you?' }} />
      <FormScreen>
        <NameField
          value={name}
          onChangeText={setTyped}
          autoFocus
          onSubmitEditing={() => void onContinue()}
        />
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          {name.trim().length > 40 ? NAME_RULE : 'The name your crew sees.'}
        </Text>
        <Button
          label="Continue"
          disabled={!isValid || isSaving}
          onPress={() => void onContinue()}
        />
        {error !== null && <Text variant="muted">{`Could not start the crawl: ${error}`}</Text>}
      </FormScreen>
    </>
  );
}
