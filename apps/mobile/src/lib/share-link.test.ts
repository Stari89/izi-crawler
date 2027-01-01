import { Platform, Share } from 'react-native';

import { shareLink } from './share-link';

const LINK = 'https://web.example.org/join/K7P2QX';
const os = Platform.OS;

afterEach(() => {
  Platform.OS = os;
  jest.restoreAllMocks();
});

// The phones. The browser's branches (its share sheet, the clipboard) run only where `isWeb` is
// true, which Jest's native preset never is: the browser test covers the copy.
test('Android gets the link as text, iOS as an address', async () => {
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: Share.sharedAction } as never);
  Platform.OS = 'android';
  await expect(shareLink(LINK)).resolves.toBe('shared');
  expect(share).toHaveBeenLastCalledWith({ message: LINK });
  Platform.OS = 'ios';
  await expect(shareLink(LINK)).resolves.toBe('shared');
  expect(share).toHaveBeenLastCalledWith({ url: LINK });
});

test('a closed sheet is dismissed, and a sheet that will not open has failed', async () => {
  const share = jest.spyOn(Share, 'share');
  share.mockResolvedValueOnce({ action: Share.dismissedAction } as never);
  await expect(shareLink(LINK)).resolves.toBe('dismissed');
  share.mockRejectedValueOnce(new Error('no activity'));
  await expect(shareLink(LINK)).resolves.toBe('failed');
});
