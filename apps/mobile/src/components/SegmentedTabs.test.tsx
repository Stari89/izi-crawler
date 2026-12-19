import { fireEvent, render, screen } from '@testing-library/react-native';

import { SegmentedTabs } from '@/components/SegmentedTabs';

const tabs = ['Nearby', 'Mine', 'Shared'] as const;

test('shows three tabs and marks the selected one', async () => {
  await render(<SegmentedTabs tabs={tabs} value="Mine" onChange={() => {}} />);
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  expect(screen.getByRole('tab', { name: 'Mine' }).props.accessibilityState.selected).toBe(true);
  expect(screen.getByRole('tab', { name: 'Nearby' }).props.accessibilityState.selected).toBe(false);
});

test('pressing a tab calls onChange', async () => {
  const onChange = jest.fn();
  await render(<SegmentedTabs tabs={tabs} value="Nearby" onChange={onChange} />);
  await fireEvent.press(screen.getByRole('tab', { name: 'Shared' }));
  expect(onChange).toHaveBeenCalledWith('Shared');
});
