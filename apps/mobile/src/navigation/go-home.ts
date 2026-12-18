import { router } from 'expo-router';

// Clears the stack and leaves Crawls as the only screen, whatever came before (the entry
// screens, the plus sheet, a live crawl).
export function resetToHome() {
  if (router.canDismiss()) router.dismissAll();
  router.replace('/crawls');
}

// Signing out ends the session: clear the stack, then land on Welcome.
export function resetToWelcome() {
  if (router.canDismiss()) router.dismissAll();
  router.replace('/');
}
