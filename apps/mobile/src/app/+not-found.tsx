import { NotFound } from '@/components/NotFound';

// Any URL no route matches, in the browser and in a link from outside the app.
export default function NotFoundScreen() {
  return <NotFound what="Page" />;
}
