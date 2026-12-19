import { fireEvent, render, screen } from '@testing-library/react-native';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';
import { ObserverPermissions } from './ObserverPermissions';

const kinds = findCrawl(ACTIVE_CRAWL_ID)!.observerKinds;
const head = () => screen.getByRole('button', { name: 'Observer permissions' });

test('is closed when it mounts, with a summary', async () => {
  await render(<ObserverPermissions kinds={kinds} />);
  expect(screen.getByText('Observers')).toBeTruthy();
  expect(screen.queryByText('Can see')).toBeNull();
  expect(screen.queryByRole('switch', { name: 'Route' })).toBeNull();
  expect(screen.getByText("Can see 4 of 7 · can't write in the chat")).toBeTruthy();
  expect(head().props.accessibilityState.expanded).toBe(false);
});

test('pressing the head opens it, and pressing again closes it', async () => {
  await render(<ObserverPermissions kinds={kinds} />);
  await fireEvent.press(head());
  expect(screen.getByText('Can see')).toBeTruthy();
  expect(screen.getByText('Can do')).toBeTruthy();
  for (const kind of kinds) {
    expect(screen.getByRole('switch', { name: kind.label })).toBeTruthy();
  }
  expect(screen.getByRole('switch', { name: 'Write in the chat' })).toBeTruthy();
  expect(head().props.accessibilityState.expanded).toBe(true);
  await fireEvent.press(head());
  expect(screen.queryByText('Can see')).toBeNull();
  expect(head().props.accessibilityState.expanded).toBe(false);
});
