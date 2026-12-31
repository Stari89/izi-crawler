import { router } from 'expo-router';

// Clears the stack and leaves Crawls as the only screen, whatever came before (the entry
// screens, the plus sheet, a live crawl).
export function resetToHome() {
  if (router.canDismiss()) router.dismissAll();
  router.replace('/crawls');
}
