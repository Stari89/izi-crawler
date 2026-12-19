import { processColor } from 'react-native';
import { render } from '@testing-library/react-native';
import { Plus } from 'lucide-react-native';
import { sunset } from '@/theme/tokens';
import { GradientIcon } from './gradient-icon';

test('strokes the icon with a url(#id) paint', async () => {
  const { toJSON } = await render(<GradientIcon icon={Plus} />);
  expect(JSON.stringify(toJSON())).toMatch(/url\(#[a-zA-Z0-9_-]+\)/);
});

test('defines a gradient with the three sunset colours', async () => {
  const { toJSON } = await render(<GradientIcon icon={Plus} size={20} strokeWidth={2} />);
  const json = JSON.stringify(toJSON());
  const expected = sunset.colors.flatMap((c, i) => [
    sunset.locations[i],
    Number(processColor(c)) | 0,
  ]);
  expect(json).toContain(`"gradient":${JSON.stringify(expected)}`);
});
