import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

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
  await fireEvent(screen.getByTestId('stop-photo-grid'), 'layout', {
    nativeEvent: { layout: { width: 300, height: 0 } },
  });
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
  await fireEvent(screen.getByTestId('stop-photo-grid'), 'layout', {
    nativeEvent: { layout: { width: 300, height: 0 } },
  });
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

test('photo tiles are squares, three to a row, and wait for the grid to be measured', async () => {
  await render(<StopDetails stop={visited} canChange={false} />);
  expect(screen.queryAllByTestId('stop-photo')).toHaveLength(0);
  await fireEvent(screen.getByTestId('stop-photo-grid'), 'layout', {
    nativeEvent: { layout: { width: 300, height: 0 } },
  });
  const tile = screen.getAllByTestId('stop-photo')[0]!;
  expect(tile).toHaveStyle({ width: 94, height: 94 });
});

test('more than 5 names show 5 avatars and a +N circle, and all the names', async () => {
  const names = Array.from({ length: 10 }, (_, i) => `Member${i}`);
  await render(<StopDetails stop={{ ...visited, checkedInBy: names }} canChange={false} />);
  expect(screen.getAllByTestId('stop-avatar', { hidden: true })).toHaveLength(5);
  expect(screen.getByText('+5', { hidden: true })).toBeTruthy();
  expect(screen.getByText(names.join(', '))).toBeTruthy();
});

test('5 names or fewer have no +N circle', async () => {
  await render(<StopDetails stop={visited} canChange={false} />);
  expect(screen.queryByText(/^\+\d/, { hidden: true })).toBeNull();
});

test('a fractional grid width still fits three tiles per row', async () => {
  await render(<StopDetails stop={visited} canChange={false} />);
  await fireEvent(screen.getByTestId('stop-photo-grid'), 'layout', {
    nativeEvent: { layout: { width: 374.67, height: 0 } },
  });
  const tile = screen.getAllByTestId('stop-photo')[0]!;
  const { width, height } = StyleSheet.flatten(tile.props.style);
  expect(Number.isInteger(width)).toBe(true);
  expect(height).toBe(width);
  expect(3 * width + 2 * 8).toBeLessThanOrEqual(374.67);
});
