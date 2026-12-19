import { Stack, useLocalSearchParams } from 'expo-router';
import { Share } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { OptionRow } from '@/components/OptionRow';
import { ToggleRow } from '@/components/SettingsRows';
import { findRoute, type SavedRoute } from '@/sample';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';

const choices: { value: SavedRoute['visibility']; label: string }[] = [
  { value: 'only-me', label: 'Only me' },
  { value: 'link', label: 'People with the link' },
  { value: 'public', label: 'Everyone (public)' },
];

export default function ShareRouteScreen() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const route = findRoute(routeId);
  const [visibility, setVisibility] = useState(route?.visibility ?? 'only-me');
  const [editable, setEditable] = useState(route?.linkEditable ?? false);
  if (!route) return <NotFound what="Route" />;
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'Share a route' }} />
      <Text variant="label">Who can see it</Text>
      {choices.map((choice) => (
        <OptionRow
          key={choice.value}
          selected={visibility === choice.value}
          onPress={() => setVisibility(choice.value)}
          title={choice.label}
        />
      ))}
      <Text variant="label" style={{ marginTop: 6 }}>
        With the link
      </Text>
      <CardRows>
        <ToggleRow
          label="People with the link can edit the stops"
          on={editable}
          value={editable}
          onValueChange={setEditable}
        />
      </CardRows>
      <View style={{ flex: 1 }} />
      <Button label="Share link" icon={Share} onPress={() => {}} />
    </FormScreen>
  );
}
