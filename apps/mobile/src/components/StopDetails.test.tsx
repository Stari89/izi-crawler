import { render, screen } from '@testing-library/react-native';

import type { Stop } from '@/sample';
import { StopDetails } from './StopDetails';

const visited: Stop = {
  id: 's1',
  name: 'Pivnica Union',
  state: 'visited',
  arrivedAt: '20:25',
  duration: '35 min',
  checkedInBy: ['Damjan', 'Ana', 'Luka'],
  madeBy: 'Damjan',
  photoCount: 4,
};
const ahead: Stop = { id: 's2', name: 'Kavarna Rog', state: 'ahead', distance: '400 m' };

test('a visited stop shows the times, the crew, who checked in and the photos', async () => {
  await render(<StopDetails stop={visited} canChange={false} />);
  expect(screen.getByText('Arrived')).toBeTruthy();
  expect(screen.getByText('20:25')).toBeTruthy();
  expect(screen.getByText('Stayed')).toBeTruthy();
  expect(screen.getByText('35 min')).toBeTruthy();
  expect(screen.getByText('Checked in · 3')).toBeTruthy();
  expect(screen.getByText('Damjan, Ana, Luka')).toBeTruthy();
  expect(screen.getByText('Checked in by Damjan')).toBeTruthy();
  expect(screen.getByText('Photos · 4')).toBeTruthy();
  expect(screen.getAllByTestId('stop-photo')).toHaveLength(4);
});

test('a current stop labels its second tile "So far"', async () => {
  await render(<StopDetails stop={{ ...visited, state: 'current' }} canChange={false} />);
  expect(screen.getByText('So far')).toBeTruthy();
  expect(screen.queryByText('Stayed')).toBeNull();
});

test('a stop without a duration has one tile', async () => {
  await render(<StopDetails stop={{ ...visited, duration: undefined }} canChange={false} />);
  expect(screen.getByText('Arrived')).toBeTruthy();
  expect(screen.queryByText('Stayed')).toBeNull();
  expect(screen.queryByText('So far')).toBeNull();
});

test('more than 6 photos show 6 tiles and the real count', async () => {
  await render(<StopDetails stop={{ ...visited, photoCount: 9 }} canChange={false} />);
  expect(screen.getAllByTestId('stop-photo')).toHaveLength(6);
  expect(screen.getByText('Photos · 9')).toBeTruthy();
});

test('a stop nobody has visited says so, with no tiles', async () => {
  await render(<StopDetails stop={ahead} canChange={false} />);
  expect(screen.getByText('Not visited yet')).toBeTruthy();
  expect(screen.getByText('Nobody yet')).toBeTruthy();
  expect(screen.getByText('No photos')).toBeTruthy();
  expect(screen.queryAllByTestId('stop-photo')).toHaveLength(0);
});

test('canChange decides whether the two buttons show', async () => {
  const { rerender } = await render(<StopDetails stop={visited} canChange={false} />);
  expect(screen.queryByText('Change venue')).toBeNull();
  expect(screen.queryByText('Undo check-in')).toBeNull();
  await rerender(<StopDetails stop={visited} canChange />);
  expect(screen.getByText('Change venue')).toBeTruthy();
  expect(screen.getByText('Undo check-in')).toBeTruthy();
});
