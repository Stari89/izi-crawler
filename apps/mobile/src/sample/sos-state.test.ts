import { act, render, screen } from '@testing-library/react-native';
import { createElement } from 'react';
import { Text } from 'react-native';

import { getSampleSos, resetSampleSos, setSampleSos, useSampleSos } from './sos-state';

afterEach(resetSampleSos);

function Probe() {
  return createElement(Text, null, useSampleSos().kind);
}

test('the default is off', () => {
  expect(getSampleSos()).toEqual({ kind: 'off' });
});

test('set changes the value and re-renders a consumer; reset goes back to off', async () => {
  await render(createElement(Probe));
  expect(screen.getByText('off')).toBeTruthy();
  await act(async () => setSampleSos({ kind: 'theirs', crawlId: 'x' }));
  expect(getSampleSos()).toEqual({ kind: 'theirs', crawlId: 'x' });
  expect(screen.getByText('theirs')).toBeTruthy();
  await act(async () => resetSampleSos());
  expect(screen.getByText('off')).toBeTruthy();
});
