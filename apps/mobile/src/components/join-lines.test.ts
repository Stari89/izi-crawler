import { askLine, cancelLine, waitingLine } from './join-lines';

test('the waiting line says who answers, and names nobody', () => {
  expect(waitingLine({ answeredBy: 'admins' })).toBe('Waiting for an admin to let you in');
  expect(waitingLine({ answeredBy: 'members' })).toBe('Waiting for the crew to let you in');
});

test('asking has a line for every outcome but the one that shows by itself', () => {
  expect(askLine('asked')).toBeNull();
  expect(askLine('asked-unseen')).toBe('You asked to join. It shows here after the next sync.');
  expect(askLine('name-not-sent')).toBe(
    'Could not send your name. Try again when you are back online.',
  );
  expect(askLine('name-missing')).toBe(
    'The server does not have your name. Check it on Profile, then ask again.',
  );
  expect(askLine('not-found')).toBe('Crawl not found. It may have ended.');
  expect(askLine('too-many-tries')).toBe('Too many tries. Wait a few minutes.');
  expect(askLine('in-crawl')).toBe('You are in a crawl.');
  expect(askLine('waiting-elsewhere')).toBe('You asked to join another crawl. Cancel that first.');
  expect(askLine('full')).toBe('Too many people are waiting to join this crawl. Try again later.');
  expect(askLine('try-again')).toBe('Something changed meanwhile. Try again.');
  expect(askLine('off')).toBe('There is no server to ask here.');
  expect(askLine('unreached')).toBe(
    'Could not reach the server. Try again when you are back online.',
  );
  expect(askLine('failed')).toBe('Could not ask to join.');
});

test('cancelling and closing say what they came to', () => {
  expect(cancelLine('gone', 'cancel')).toBeNull();
  expect(cancelLine('gone-unseen', 'cancel')).toBe('Cancelled. It shows here after the next sync.');
  expect(cancelLine('gone-unseen', 'close')).toBe('Closed. It shows here after the next sync.');
  expect(cancelLine('try-again', 'cancel')).toBe('Something changed meanwhile. Try again.');
  expect(cancelLine('off', 'close')).toBe('There is no server to ask here.');
  expect(cancelLine('unreached', 'cancel')).toBe(
    'Could not reach the server. Try again when you are back online.',
  );
  expect(cancelLine('failed', 'cancel')).toBe('Could not cancel the request.');
  expect(cancelLine('failed', 'close')).toBe('Could not close it.');
});
