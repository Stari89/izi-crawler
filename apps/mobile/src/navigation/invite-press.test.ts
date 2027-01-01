import { forgetInvitePresses, noteInvitePress, wasInvitePressed } from './invite-press';

afterEach(forgetInvitePresses);

it('remembers a press for its code and its person only', () => {
  noteInvitePress('ana', 'ABC234');
  expect(wasInvitePressed('ana', 'ABC234')).toBe(true);
  expect(wasInvitePressed('ana', 'ABC235')).toBe(false);
  expect(wasInvitePressed('bor', 'ABC234')).toBe(false);
});

it('forgets', () => {
  noteInvitePress('ana', 'ABC234');
  forgetInvitePresses();
  expect(wasInvitePressed('ana', 'ABC234')).toBe(false);
});
