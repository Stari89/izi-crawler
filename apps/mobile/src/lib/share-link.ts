import { Platform, Share } from 'react-native';

import { isWeb } from '@/theme/platform';

// 'shared': the share sheet took it. 'copied': there is no share sheet (most desktop browsers),
// so the link is on the clipboard. 'dismissed': the person closed the sheet. 'failed': neither
// could be done (a browser page that may not write to the clipboard).
export type ShareOutcome = 'shared' | 'copied' | 'dismissed' | 'failed';

// Hands a link to the phone's share sheet, or to the browser's; a browser without one gets the
// link copied.
export async function shareLink(url: string): Promise<ShareOutcome> {
  if (!isWeb) {
    try {
      // iOS shares an address as one; Android's sheet takes text only.
      const result = await Share.share(Platform.OS === 'ios' ? { url } : { message: url });
      return result.action === Share.dismissedAction ? 'dismissed' : 'shared';
    } catch {
      return 'failed';
    }
  }
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ url });
      return 'shared';
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === 'AbortError') return 'dismissed';
      // A browser that has the sheet and will not open it now: the clipboard is next.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
