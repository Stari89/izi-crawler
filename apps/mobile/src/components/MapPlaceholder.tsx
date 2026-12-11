import { StyleSheet, Text, View } from 'react-native';

export function MapPlaceholder({ label }: { label: string }) {
  return (
    <View style={styles.box}>
      <Text>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    height: 160,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
