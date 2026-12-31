import { fireEvent, render, screen } from '@testing-library/react-native';

import { CrawlLists } from './CrawlLists';

const planned = [{ id: 'p1', name: 'Planned one', line: 'Sat · 20:00' }];
const past = [{ id: 'e1', name: 'Past one', line: '12 stops' }];

test('shows both lists and routes presses by id', async () => {
  const onOpenPlanned = jest.fn();
  const onOpenPast = jest.fn();
  await render(
    <CrawlLists
      planned={planned}
      past={past}
      onOpenPlanned={onOpenPlanned}
      onOpenPast={onOpenPast}
    />,
  );
  expect(screen.getByText('Planned')).toBeTruthy();
  expect(screen.getByText('Past')).toBeTruthy();
  expect(screen.getByText('Sat · 20:00')).toBeTruthy();
  expect(screen.getByText('12 stops')).toBeTruthy();
  await fireEvent.press(screen.getByText('Planned one'));
  expect(onOpenPlanned).toHaveBeenCalledWith('p1');
  await fireEvent.press(screen.getByText('Past one'));
  expect(onOpenPast).toHaveBeenCalledWith('e1');
});

test('hides an empty Planned heading', async () => {
  await render(
    <CrawlLists planned={[]} past={past} onOpenPlanned={jest.fn()} onOpenPast={jest.fn()} />,
  );
  expect(screen.queryByText('Planned')).toBeNull();
  expect(screen.getByText('Past')).toBeTruthy();
});

test('shows the empty text when both are empty', async () => {
  await render(
    <CrawlLists planned={[]} past={[]} onOpenPlanned={jest.fn()} onOpenPast={jest.fn()} />,
  );
  expect(screen.queryByText('Planned')).toBeNull();
  expect(screen.queryByText('Past')).toBeNull();
  expect(screen.getByText('Planned and past crawls will show up here.')).toBeTruthy();
});

test('a start that was not sent is a row above the lists, with its reason and Discard', async () => {
  const onDiscard = jest.fn();
  await render(
    <CrawlLists
      notSent={[{ id: 'r1', name: 'Friday night', reason: 'You are already in a crawl' }]}
      onDiscard={onDiscard}
      planned={[]}
      past={past}
      onOpenPlanned={() => {}}
      onOpenPast={() => {}}
    />,
  );
  expect(screen.getByText('Friday night')).toBeTruthy();
  expect(screen.getByText('Not sent: You are already in a crawl')).toBeTruthy();
  expect(screen.getByText('Past')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Discard Friday night' }));
  expect(onDiscard).toHaveBeenCalledWith('r1');
});

test('with only a start that was not sent, the empty line still shows', async () => {
  await render(
    <CrawlLists
      notSent={[{ id: 'r1', name: 'Friday night', reason: 'the server did not take it' }]}
      planned={[]}
      past={[]}
      onOpenPlanned={() => {}}
      onOpenPast={() => {}}
    />,
  );
  expect(screen.getByText('Not sent: the server did not take it')).toBeTruthy();
  expect(screen.getByText('Planned and past crawls will show up here.')).toBeTruthy();
});
