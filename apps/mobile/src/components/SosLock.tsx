import { Redirect, usePathname } from 'expo-router';

import { useSampleSos } from '@/sample';

// While the user's own SOS is open, "SOS sent" is the only screen they can be on. The Redirect
// waits for the router to be ready, which an effect calling router.replace would not.
export function SosLock() {
  const state = useSampleSos();
  const pathname = usePathname();
  if (state.kind !== 'mine' || pathname === `/crawl/${state.crawlId}/sos/sent`) return null;
  return (
    <Redirect
      href={{ pathname: '/crawl/[crawlId]/sos/sent', params: { crawlId: state.crawlId } }}
    />
  );
}
