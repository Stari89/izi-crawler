import { render, screen } from '@testing-library/react-native';

import { InviteCard, inviteCardLine } from './InviteCard';

const crawl = {
  name: 'Stag night',
  startedAt: '2026-12-18T19:10:00.000Z',
  startedByName: 'Ana',
  memberCount: 3,
};

test('shows the name, who started it and how many are in it, live', async () => {
  await render(<InviteCard crawl={crawl} />);
  expect(screen.getByText('Live now')).toBeTruthy();
  expect(screen.getByTestId('live-dot')).toBeTruthy();
  expect(screen.getByText('Stag night')).toBeTruthy();
  expect(screen.getByText('Started by Ana · 3 members')).toBeTruthy();
});

test('a crawl with no name shows the one made from its start', async () => {
  await render(<InviteCard crawl={{ ...crawl, name: null }} />);
  expect(screen.getByText(/^(Friday|Saturday) (morning|afternoon|night)$/)).toBeTruthy();
});

test('another label has no live dot', async () => {
  await render(<InviteCard crawl={crawl} label="Ended" />);
  expect(screen.getByText('Ended')).toBeTruthy();
  expect(screen.queryByTestId('live-dot')).toBeNull();
});

test('the line leaves out what is not known', () => {
  expect(inviteCardLine({ ...crawl, memberCount: 1 })).toBe('Started by Ana · 1 member');
  expect(inviteCardLine({ ...crawl, startedByName: null })).toBe('3 members');
  expect(inviteCardLine({ ...crawl, memberCount: 0 })).toBe('Started by Ana');
  expect(inviteCardLine({ ...crawl, startedByName: null, memberCount: 0 })).toBeNull();
});
