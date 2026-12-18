import { anglePoints } from './gradient';

const close = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 3);
  expect(p.y).toBeCloseTo(y, 3);
};

test('90° runs left to right through the middle', () => {
  const { start, end } = anglePoints(90, 200, 50);
  close(start, 0, 0.5);
  close(end, 1, 0.5);
});

test('180° runs top to bottom', () => {
  const { start, end } = anglePoints(180, 100, 100);
  close(start, 0.5, 0);
  close(end, 0.5, 1);
});

test('120° on a square, like CSS', () => {
  const { start, end } = anglePoints(120, 100, 100);
  close(start, -0.0915, 0.1585);
  close(end, 1.0915, 0.8415);
});

test('a box not measured yet falls back to the square case', () => {
  expect(anglePoints(120, 0, 0)).toEqual(anglePoints(120, 1, 1));
});

test('120� on a wide box overshoots the box vertically, like CSS', () => {
  const { start, end } = anglePoints(120, 200, 50);
  close(start, 0.0709, -0.491);
  close(end, 0.9291, 1.491);
});
