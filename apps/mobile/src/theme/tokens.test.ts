import fs from 'node:fs';
import path from 'node:path';
import { colors, sosGradient } from './tokens';

const css = fs.readFileSync(path.join(__dirname, '..', '..', 'global.css'), 'utf8');
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

test.each(Object.entries(colors))('global.css has --color-%s equal to tokens.ts', (key, value) => {
  const match = css.match(new RegExp(`--color-${kebab(key)}:\\s*([^;]+);`));
  expect(match?.[1].trim().toLowerCase()).toBe(value.toLowerCase());
});

test('the exact agreed values', () => {
  expect(colors).toMatchObject({
    background: '#0C0714',
    card: '#160E24',
    cardRaised: '#1E1430',
    foreground: '#FBF1FF',
    mutedForeground: '#A99BB8',
    orange: '#FF8A4C',
    pink: '#FF4FA3',
    violet: '#9B5CFF',
    sos: '#E5173F',
    sosStart: '#FF4A3D',
    sosEnd: '#C2125C',
    skeleton: '#221833',
    ownBubble: '#2A1530',
    tabBar: '#0F0919',
    white: '#FFFFFF',
    border: 'rgba(255, 255, 255, 0.09)',
  });
});

test('the SOS gradient runs start, flat red, end at 120 degrees', () => {
  expect(sosGradient.colors).toEqual(['#FF4A3D', '#E5173F', '#C2125C']);
  expect(sosGradient.locations).toEqual([0, 0.55, 1]);
  expect(sosGradient.angle).toBe(120);
});
