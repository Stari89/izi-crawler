import { fireEvent, render, screen } from '@testing-library/react-native';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';
import { ObserverPermissions } from './ObserverPermissions';

const kinds = findCrawl(ACTIVE_CRAWL_ID)!.observerKinds;
const body = () => screen.getByTestId('observer-permissions-body', { includeHiddenElements: true });
const head = () => screen.getByRole('button', { name: 'Observer permissions' });

test('is closed when it mounts, with a summary', async () => {
  await render(<ObserverPermissions kinds={kinds} />);
  expect(screen.getByText('Observers')).toBeTruthy();
  expect(body()).toHaveStyle({ display: 'none' });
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
  expect(body()).toHaveStyle({ display: 'flex' });
  await fireEvent.press(head());
  expect(body()).toHaveStyle({ display: 'none' });
  expect(head().props.accessibilityState.expanded).toBe(false);
});

test('the head says the summary as its hint', async () => {
  await render(<ObserverPermissions kinds={kinds} />);
  expect(head().props.accessibilityHint).toBe("Can see 4 of 7 · can't write in the chat");
});

test('closing and reopening keeps the switches where they were', async () => {
  await render(<ObserverPermissions kinds={kinds} />);
  await fireEvent.press(head());
  const route = () => screen.getByRole('switch', { name: 'Route' });
  const was = route().props.value ?? route().props.accessibilityState?.checked;
  await fireEvent.press(route());
  const changed = route().props.value ?? route().props.accessibilityState?.checked;
  expect(changed).toBe(!was);
  await fireEvent.press(head());
  await fireEvent.press(head());
  expect(route().props.value ?? route().props.accessibilityState?.checked).toBe(changed);
});
