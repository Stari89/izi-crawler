import { ScrollView, StyleSheet } from 'react-native';

export default function RoutesScreen() {
  return <ScrollView contentContainerStyle={styles.container} />;
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
});
