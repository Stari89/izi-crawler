import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { routes, type SavedRoute } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

type SubTab = 'Nearby' | 'Mine' | 'Shared';
const subTabs: SubTab[] = ['Nearby', 'Mine', 'Shared'];

const visibilityLabels: Record<SavedRoute['visibility'], string> = {
  'only-me': 'only me',
  link: 'link',
  public: 'public',
};

function detailLine(route: SavedRoute): string {
  const stops = `${route.stops.length} ${route.stops.length === 1 ? 'stop' : 'stops'}`;
  if (route.list === 'public') return `${stops} · used ${route.timesUsed} times`;
  if (route.list === 'shared') {
    return `${stops} · by ${route.author} · ${route.linkEditable ? 'you can edit' : 'view only'}`;
  }
  const visibility = visibilityLabels[route.visibility];
  return `${stops} · ${route.visibility === 'link' && route.linkEditable ? 'link, editable' : visibility}`;
}

function RouteRow({ route, onPick }: { route: SavedRoute; onPick: (route: SavedRoute) => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => onPick(route)} style={styles.row}>
      <Text>{route.name}</Text>
      <Text>{detailLine(route)}</Text>
    </Pressable>
  );
}

// The Routes content: the Home tab and the route picker both show it.
export function RoutesBrowser({ onPick }: { onPick: (route: SavedRoute) => void }) {
  const [tab, setTab] = useState<SubTab>('Nearby');
  const list = (kind: SavedRoute['list']) => routes.filter((route) => route.list === kind);
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.tabs}>
        {subTabs.map((name) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === name }}
            onPress={() => setTab(name)}
            style={[styles.tab, tab === name && styles.tabOn]}
          >
            <Text>{name}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'Nearby' && (
        <>
          <MapPlaceholder label="Map around me: public routes drawn as lines" />
          <Text style={styles.label}>Popular here</Text>
          {list('public').map((route) => (
            <RouteRow key={route.id} route={route} onPick={onPick} />
          ))}
        </>
      )}
      {tab === 'Mine' && (
        <>
          <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
            <Text>New route</Text>
          </Pressable>
          {list('mine').map((route) => (
            <RouteRow key={route.id} route={route} onPick={onPick} />
          ))}
        </>
      )}
      {tab === 'Shared' &&
        list('shared').map((route) => <RouteRow key={route.id} route={route} onPick={onPick} />)}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flex: 1, borderWidth: 1, borderColor: colors.border, padding: 10, alignItems: 'center' },
  tabOn: { borderWidth: 3, borderColor: colors.orange },
  label: { fontFamily: fonts.bodySemibold },
  row: { borderWidth: 1, borderColor: colors.border, padding: 12, gap: 2 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
