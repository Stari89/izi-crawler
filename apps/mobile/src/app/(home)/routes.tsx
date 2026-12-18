import { router } from 'expo-router';

import { RoutesBrowser } from '@/components/RoutesBrowser';

export default function RoutesScreen() {
  return (
    <RoutesBrowser
      onPick={(route) =>
        router.push({ pathname: '/route/[routeId]', params: { routeId: route.id } })
      }
    />
  );
}
