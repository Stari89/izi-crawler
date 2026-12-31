import path from 'node:path';

import { screen, waitFor } from '@testing-library/react-native';
import { renderRouter, type RenderRouterResult } from 'expo-router/testing-library';

// Renders the real route tree in src/app, like the app does, and waits until its database is
// open: nothing is drawn before that.
export async function renderApp(initialUrl = '/'): Promise<RenderRouterResult> {
  const app = await renderRouter(path.join(__dirname, '..', 'app'), { initialUrl });
  await waitFor(() => {
    expect(screen.toJSON()).not.toBeNull();
    expect(screen.queryByTestId('data-cover')).toBeNull();
  });
  return app;
}
