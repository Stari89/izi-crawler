import { router, type Href } from 'expo-router';

import { isWeb } from '@/theme/platform';

// Back one screen. In the browser a page loaded or reloaded directly has nothing beneath it, and
// back would do nothing; it then goes to `fallback`, the screen the phone would have beneath. On
// the phone it is router.back(), as always.
export function goBack(fallback: Href = '/crawls') {
  if (isWeb && !router.canGoBack()) router.replace(fallback);
  else router.back();
}
