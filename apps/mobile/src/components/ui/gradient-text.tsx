import MaskedView from '@react-native-masked-view/masked-view';
import * as React from 'react';
import { Text, type TextProps, type ViewProps } from 'react-native';
import { Sunset } from './sunset';

// The library's own typings do not satisfy the JSX element check with React 19's types.
const Masked = MaskedView as unknown as React.ComponentType<
  ViewProps & { maskElement: React.ReactElement }
>;

// Text filled with the sunset gradient: the visible text is the mask over a gradient, and an
// invisible copy of the same text gives the element its size. Only the mask is exposed to
// screen readers.
function GradientText({ children, style, ...props }: TextProps & { children: string }) {
  return (
    <Masked
      maskElement={
        <Text {...props} style={style}>
          {children}
        </Text>
      }
    >
      <Sunset>
        <Text
          {...props}
          style={[style, { opacity: 0 }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {children}
        </Text>
      </Sunset>
    </Masked>
  );
}

export { GradientText };
