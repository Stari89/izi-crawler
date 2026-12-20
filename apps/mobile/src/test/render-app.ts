import path from 'node:path';

import { renderRouter, type RenderRouterResult } from 'expo-router/testing-library';

// Renders the real route tree in src/app, like the app does.
export function renderApp(initialUrl = '/'): Promise<RenderRouterResult> {
  return renderRouter(path.join(__dirname, '..', 'app'), { initialUrl });
}
