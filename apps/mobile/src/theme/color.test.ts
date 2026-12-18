import { withAlpha } from './color';

test('turns a hex colour into an rgba string', () => {
  expect(withAlpha('#FF8A4C', 0.1)).toBe('rgba(255, 138, 76, 0.1)');
  expect(withAlpha('#9B5CFF', 0.12)).toBe('rgba(155, 92, 255, 0.12)');
});
