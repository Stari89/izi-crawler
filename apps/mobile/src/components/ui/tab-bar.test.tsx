import { fireEvent, render, screen } from '@testing-library/react-native';
import { Map, ListOrdered, MessageCircle, Users } from 'lucide-react-native';
import { TabBar, type TabItem } from './tab-bar';

const tabs: TabItem[] = [
  { key: 'map', label: 'Map', icon: Map },
  { key: 'stops', label: 'Stops', icon: ListOrdered },
  { key: 'chat', label: 'Chat', icon: MessageCircle },
  { key: 'crew', label: 'Crew', icon: Users },
];

test('pressing a tab calls onTabPress with its key', async () => {
  const onTabPress = jest.fn();
  await render(<TabBar tabs={tabs} activeKey="map" onTabPress={onTabPress} />);
  await fireEvent.press(screen.getByRole('tab', { name: 'Chat' }));
  expect(onTabPress).toHaveBeenCalledWith('chat');
});

test('only the active tab is selected', async () => {
  await render(<TabBar tabs={tabs} activeKey="stops" onTabPress={jest.fn()} />);
  expect(screen.getByRole('tab', { name: 'Stops' })).toBeSelected();
  expect(screen.getByRole('tab', { name: 'Map' })).not.toBeSelected();
  expect(screen.getByRole('tab', { name: 'Crew' })).not.toBeSelected();
});

test('the centre button sits between tab 2 and tab 3 and is pressable', async () => {
  const onPress = jest.fn();
  await render(
    <TabBar
      tabs={tabs}
      activeKey="map"
      onTabPress={jest.fn()}
      center={{ label: 'Check in', onPress, wide: true }}
    />,
  );
  const labels = screen
    .getAllByLabelText(/^(Map|Stops|Check in|Chat|Crew)$/)
    .map((n) => n.props.accessibilityLabel);
  expect(labels).toEqual(['Map', 'Stops', 'Check in', 'Chat', 'Crew']);
  await fireEvent.press(screen.getByLabelText('Check in'));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('no centre button without center', async () => {
  await render(<TabBar tabs={tabs} activeKey="map" onTabPress={jest.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getAllByRole('tab')).toHaveLength(4);
});

test('badge 0 shows nothing, badge 3 shows 3', async () => {
  await render(
    <TabBar
      tabs={[
        { ...tabs[0], badge: 0 },
        { ...tabs[2], badge: 3 },
      ]}
      activeKey="map"
      onTabPress={jest.fn()}
    />,
  );
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByText('3')).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Chat' }).props.accessibilityValue).toEqual({
    text: '3 unread',
  });
  expect(screen.getByRole('tab', { name: 'Map' }).props.accessibilityValue?.text).toBeUndefined();
});

test('an icon centre button renders without label text', async () => {
  const Icon = Map;
  await render(
    <TabBar
      tabs={tabs.slice(0, 2)}
      activeKey="map"
      onTabPress={jest.fn()}
      center={{ label: 'Add', icon: Icon, onPress: jest.fn() }}
    />,
  );
  expect(screen.getByLabelText('Add')).toBeTruthy();
  expect(screen.queryByText('Add')).toBeNull();
});

test('every tab label row has the same fixed height, with or without a badge', async () => {
  const withBadge = tabs.map((t) => (t.key === 'chat' ? { ...t, badge: 2 } : t));
  await render(<TabBar tabs={withBadge} activeKey="map" onTabPress={jest.fn()} />);
  const heights = screen
    .getAllByRole('tab')
    .map((tab) => tab.children[1] as unknown as { props: { style: { height: number } } });
  expect(heights.every((h) => h.props.style.height === 20)).toBe(true);
});
