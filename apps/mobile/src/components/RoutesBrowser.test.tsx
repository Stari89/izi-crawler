import { fireEvent, render, screen } from '@testing-library/react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { RoutesBrowser } from '@/components/RoutesBrowser';

test('Nearby is selected first and shows Popular here', async () => {
  await render(<RoutesBrowser onPick={() => {}} />);
  expect(screen.getByRole('tab', { name: 'Nearby' }).props.accessibilityState.selected).toBe(true);
  expect(screen.getByText('Popular here')).toBeTruthy();
});

test('Mine shows New route as a button and the own routes', async () => {
  await render(<RoutesBrowser onPick={() => {}} />);
  await fireEvent.press(screen.getByRole('tab', { name: 'Mine' }));
  expect(screen.getByRole('button', { name: 'New route' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Trnovo round, / })).toBeTruthy();
});

test('Shared shows Siska tour', async () => {
  await render(<RoutesBrowser onPick={() => {}} />);
  await fireEvent.press(screen.getByRole('tab', { name: 'Shared' }));
  expect(screen.getByRole('button', { name: /^Siska tour, / })).toBeTruthy();
});

test('MapPlaceholder draws route pins and keeps its label', async () => {
  await render(<MapPlaceholder label="Map of the route" routePins={4} />);
  expect(screen.getByRole('image', { name: 'Map of the route' })).toBeTruthy();
  for (const n of [1, 2, 3, 4]) expect(screen.getByTestId(`map-pin-${n}`)).toBeTruthy();
  expect(screen.queryByTestId('map-pin-5')).toBeNull();
});

test('MapPlaceholder with no pins and no lines draws no pins', async () => {
  await render(<MapPlaceholder label="Empty map" routePins={0} />);
  expect(screen.getByRole('image', { name: 'Empty map' })).toBeTruthy();
  expect(screen.queryByTestId('map-pin-1')).toBeNull();
});
