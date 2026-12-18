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
