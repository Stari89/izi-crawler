import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { RoutesBrowser } from '@/components/RoutesBrowser';
import { colors } from '@/theme/tokens';

test('the selected sub-tab has the orange border and the others do not', async () => {
  await render(<RoutesBrowser onPick={() => {}} />);
  const selected = StyleSheet.flatten(screen.getByRole('button', { name: 'Nearby' }).props.style);
  const other = StyleSheet.flatten(screen.getByRole('button', { name: 'Mine' }).props.style);
  expect(selected.borderColor).toBe(colors.orange);
  expect(other.borderColor).not.toBe(colors.orange);
});
