import { cn } from '@/lib/utils';
import * as React from 'react';
import { View } from 'react-native';
import { Sunset } from './sunset';

type CardProps = { children?: React.ReactNode; className?: string; testID?: string };

function Card({ children, className, testID }: CardProps) {
  return (
    <View
      testID={testID}
      className={cn('bg-card border-border rounded-2xl border px-4 py-3.5', className)}
    >
      {children}
    </View>
  );
}

function GradientCard({ children, className, testID }: CardProps) {
  return (
    <Sunset testID={testID} style={{ borderRadius: 18, padding: 1 }}>
      <View
        testID={testID ? `${testID}-inner` : undefined}
        className={cn('bg-card p-4', className)}
        style={{ borderRadius: 17 }}
      >
        {children}
      </View>
    </Sunset>
  );
}

export { Card, GradientCard };
