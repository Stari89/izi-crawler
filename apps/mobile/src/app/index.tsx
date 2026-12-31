import { Redirect } from 'expo-router';

// The app opens on Crawls and asks nothing first.
export default function IndexScreen() {
  return <Redirect href="/crawls" />;
}
