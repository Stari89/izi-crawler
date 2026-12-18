import { LinearGradient } from 'expo-linear-gradient';
import * as React from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type ViewProps } from 'react-native';
import { anglePoints } from '@/theme/gradient';
import { sunset } from '@/theme/tokens';

function Sunset({ children, onLayout, style, ...props }: ViewProps & { className?: string }) {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const { start, end } = anglePoints(sunset.angle, size.width, size.height);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    onLayout?.(e);
  };

  return (
    <View {...props} style={[styles.clip, style]} onLayout={handleLayout}>
      <LinearGradient
        colors={sunset.colors}
        locations={sunset.locations}
        start={start}
        end={end}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ clip: { overflow: 'hidden' } });

export { Sunset };
