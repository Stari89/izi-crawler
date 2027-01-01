import { fireEvent, render, screen } from '@testing-library/react-native';
import { Map, ListOrdered, MapPinCheck, MessageCircle, Users } from 'lucide-react-native';
import { colors } from '@/theme/tokens';
import { StyleSheet, type ViewStyle } from 'react-native';
import { BAR_TOP_PADDING, RISE, TabBar, type TabItem } from './tab-bar';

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
      center={{ label: 'Check in', icon: MapPinCheck, onPress }}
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
        { ...tabs[3], badge: 2, badgeWord: 'waiting to join' },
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
  // A badge that counts something else says what.
  expect(screen.getByRole('tab', { name: 'Crew' }).props.accessibilityValue).toEqual({
    text: '2 waiting to join',
  });
  expect(screen.getByRole('tab', { name: 'Map' }).props.accessibilityValue?.text).toBeUndefined();
});

test('the centre button is a button named by its label, with the label shown under the circle', async () => {
  await render(
    <TabBar
      tabs={tabs.slice(0, 2)}
      activeKey="map"
      onTabPress={jest.fn()}
      center={{ label: 'Crawl!', icon: Map, onPress: jest.fn() }}
    />,
  );
  expect(screen.getByRole('button', { name: 'Crawl!' })).toBeTruthy();
  expect(screen.getByText('Crawl!')).toBeTruthy();
});

test('the open tab has no underline mark', async () => {
  await render(<TabBar tabs={tabs} activeKey="map" onTabPress={jest.fn()} />);
  expect(screen.queryByTestId('tab-active-mark')).toBeNull();
});

test('the open tab icon is drawn in a gradient, closed tabs in the muted colour', async () => {
  const seen: Record<string, unknown> = {};
  const probe = (key: string) =>
    function Probe({ color }: { color?: string }) {
      seen[key] = color;
      return null;
    };
  await render(
    <TabBar
      tabs={[
        { key: 'a', label: 'A', icon: probe('a') as never },
        { key: 'b', label: 'B', icon: probe('b') as never },
      ]}
      activeKey="a"
      onTabPress={jest.fn()}
    />,
  );
  expect(seen.a).toMatch(/^url\(#.+\)$/);
  expect(seen.b).toBe(colors.mutedForeground);
});

test('the badge sits on the icon and does not share the label row', async () => {
  const withBadge = tabs.map((t) => (t.key === 'chat' ? { ...t, badge: 3 } : t));
  await render(<TabBar tabs={withBadge} activeKey="map" onTabPress={jest.fn()} />);
  const chat = screen.getByRole('tab', { name: 'Chat' });
  const [iconBox, labelRow] = chat.children as unknown as {
    props: { style: unknown };
    children: unknown[];
  }[];
  expect(JSON.stringify(labelRow.children)).not.toContain('"3"');
  expect(JSON.stringify(iconBox.children)).toContain('"3"');
});

test('every tab label row has the same fixed height, with or without a badge', async () => {
  const withBadge = tabs.map((t) => (t.key === 'chat' ? { ...t, badge: 2 } : t));
  await render(<TabBar tabs={withBadge} activeKey="map" onTabPress={jest.fn()} />);
  const heights = screen
    .getAllByRole('tab')
    .map((tab) => tab.children[1] as unknown as { props: { style: { height: number } } });
  expect(heights.every((h) => h.props.style.height === 20)).toBe(true);
});

test('the centre Pressable, not the circle, carries the negative top margin (Android touch bounds)', async () => {
  await render(
    <TabBar
      tabs={tabs.slice(0, 2)}
      activeKey="map"
      onTabPress={jest.fn()}
      center={{ label: 'Crawl!', icon: Map, onPress: jest.fn() }}
    />,
  );
  const button = screen.getByRole('button', { name: 'Crawl!' });
  const circle = button.children[0] as unknown as { props: { style: ViewStyle } };
  const buttonStyle = StyleSheet.flatten(button.props.style);
  const circleStyle = StyleSheet.flatten(circle.props.style);
  expect(buttonStyle.marginTop).toBe(-(RISE + BAR_TOP_PADDING));
  expect(circleStyle?.marginTop ?? 0).toBeGreaterThanOrEqual(0);
});
