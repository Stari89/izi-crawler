import path from 'node:path';

import { act, screen, waitFor } from '@testing-library/react-native';
import { type Href, router } from 'expo-router';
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

// Opens a screen from Crawls, as a press there does: Crawls stays beneath it. For the sample
// screens, which nothing on Crawls leads to since it reads the database.
export async function renderAppFromCrawls(href: Href): Promise<RenderRouterResult> {
  const app = await renderApp('/crawls');
  await act(async () => {
    router.push(href);
  });
  return app;
}
