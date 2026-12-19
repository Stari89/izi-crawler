import { ChevronDown, ChevronUp, Eye } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';

import { ToggleRow } from '@/components/SettingsRows';
import { Card } from '@/components/ui/card';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Text } from '@/components/ui/text';
import type { ObserverKind } from '@/sample';
import { colors, fonts } from '@/theme/tokens';

function Hairline() {
  return <View style={{ height: 1, backgroundColor: colors.border }} />;
}

// The observer section of both settings screens: one card, closed until the head is pressed.
export function ObserverPermissions({ kinds }: { kinds: ObserverKind[] }) {
  const [expanded, setExpanded] = React.useState(false);
  // The summary reads `kinds` as passed: the skeleton keeps no state, so it ignores the switches.
  const on = kinds.filter((kind) => kind.on).length;
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <>
      <Text variant="label" style={{ marginTop: 6 }}>
        Observers
      </Text>
      <Card className="py-0">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Observer permissions"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}
        >
          <GradientIcon icon={Eye} size={18} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>
              Observer permissions
            </Text>
            <Text variant="muted" style={{ fontSize: 12.5 }}>
              {`Can see ${on} of ${kinds.length} · can't write in the chat`}
            </Text>
          </View>
          <Chevron size={18} color={colors.mutedForeground} />
        </Pressable>
        {expanded ? (
          <>
            <Hairline />
            <Text variant="label" style={{ marginTop: 12 }}>
              Can see
            </Text>
            {kinds.map((kind, i) => (
              <React.Fragment key={kind.label}>
                {i > 0 ? <Hairline /> : null}
                <ToggleRow label={kind.label} on={kind.on} />
              </React.Fragment>
            ))}
            <Hairline />
            <Text variant="label" style={{ marginTop: 12 }}>
              Can do
            </Text>
            <ToggleRow label="Write in the chat" note={'Needs "Chat" above'} on={false} />
          </>
        ) : null}
      </Card>
    </>
  );
}
