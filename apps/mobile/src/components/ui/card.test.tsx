import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { Card, GradientCard } from './card';

jest.mock('./sunset', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Sunset: ({ children, ...p }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...p, testID: 'sunset' }, children),
  };
});

test('GradientCard renders its children inside a Sunset', async () => {
  await render(
    <GradientCard>
      <Text>Inside</Text>
    </GradientCard>,
  );
  expect(screen.getByTestId('sunset')).toContainElement(screen.getByText('Inside'));
});

test('Card renders its children', async () => {
  await render(
    <Card>
      <Text>Plain</Text>
    </Card>,
  );
  expect(screen.getByText('Plain')).toBeTruthy();
});

test('GradientCard puts className on the inner content view, not the Sunset', async () => {
  await render(
    <GradientCard testID="gc" className="gap-2">
      <Text>Inside</Text>
    </GradientCard>,
  );
  expect(screen.getByTestId('gc-inner').props.className).toContain('gap-2');
  expect(screen.getByTestId('gc-inner')).toContainElement(screen.getByText('Inside'));
  expect(screen.getByTestId('sunset').props.className).toBeUndefined();
});
