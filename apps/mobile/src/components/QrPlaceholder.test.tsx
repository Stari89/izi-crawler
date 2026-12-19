import { qrPlaceholderMatrix } from './QrPlaceholder';

test('the QR placeholder matrix is 21 x 21 with three finder patterns', () => {
  const m = qrPlaceholderMatrix();
  expect(m).toHaveLength(21);
  m.forEach((row) => expect(row).toHaveLength(21));
  expect(m[0]![0]).toBe(true);
  expect(m[0]![20]).toBe(true);
  expect(m[20]![0]).toBe(true);
  expect(m[1]![1]).toBe(false);
  expect(m[3]![3]).toBe(true);
  expect(qrPlaceholderMatrix()).toEqual(m);
});
