import Constants from 'expo-constants';

import { isWeb } from '@/theme/platform';

import { resolveApiUrl } from './api-url';

// The API this build of the app talks to, or undefined when nothing says where it is. The one
// place that reads the environment, the dev server's host and the page's host for it.
export function appApiUrl(): string | undefined {
  return resolveApiUrl(
    process.env.EXPO_PUBLIC_API_URL,
    __DEV__ ? Constants.expoConfig?.hostUri : undefined,
    isWeb ? window.location.hostname : undefined,
  );
}
