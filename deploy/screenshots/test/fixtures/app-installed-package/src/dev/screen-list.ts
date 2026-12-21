// Through a file of its own, as an app's import would usually come: semver is installed beside the tools,
// so Node could load it, but the container has no node_modules of the app.
import { version } from '@/sample/installed';

export const screenList = [{ group: 'a', title: 'A', href: '/', path: '/', x: version }];
