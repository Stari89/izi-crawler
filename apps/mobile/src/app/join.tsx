import { router, Stack } from 'expo-router';

import { FormScreen } from '@/components/FormScreen';
import { ScannerFrame } from '@/components/ScannerFrame';
import { Button } from '@/components/ui/button';
import { Divider } from '@/components/ui/divider';
import { TextField } from '@/components/ui/text-field';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

export default function JoinScreen() {
  const crawl = findCrawl(ACTIVE_CRAWL_ID)!;
  return (
    <>
      <Stack.Screen options={{ title: 'Join a crawl' }} />
      <FormScreen>
        <ScannerFrame />
        <Divider label="or type the code" />
        <TextField variant="code" defaultValue={crawl.joinCode} accessibilityLabel="Join code" />
        <Button
          label="Join"
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/who', params: { crawlId: crawl.id } })
          }
        />
      </FormScreen>
    </>
  );
}
