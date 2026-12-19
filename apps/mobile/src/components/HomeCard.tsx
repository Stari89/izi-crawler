import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { GradientCard } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';

export type HomeCardProps =
  | { state: 'active'; name: string; line: string; onBack: () => void }
  | {
      state: 'today';
      name: string;
      time: string;
      line: string;
      isAdmin: boolean;
      onStart: () => void;
      onOpen: () => void;
    }
  | { state: 'idle'; onStart: () => void };

function Label({ children, live }: { children: string; live?: boolean }) {
  return (
    <View className="flex-row items-center gap-2">
      {live ? <LiveDot /> : null}
      <Text variant="label">{children}</Text>
    </View>
  );
}

export function HomeCard(props: HomeCardProps) {
  if (props.state === 'active') {
    return (
      <GradientCard className="gap-3">
        <Label live>Live now</Label>
        <Text variant="display" style={{ fontSize: 20 }}>
          {props.name}
        </Text>
        <Text variant="muted">{props.line}</Text>
        <Button label="Back to crawl" onPress={props.onBack} />
      </GradientCard>
    );
  }
  if (props.state === 'today') {
    return (
      <GradientCard className="gap-3">
        <Label>{`Today · ${props.time}`}</Label>
        <Text variant="display" style={{ fontSize: 20 }}>
          {props.name}
        </Text>
        <Text variant="muted">{props.line}</Text>
        {props.isAdmin ? (
          <View className="gap-2">
            <Button label="Start the crawl" onPress={props.onStart} />
            <Button label="Open" variant="outline" onPress={props.onOpen} />
          </View>
        ) : (
          <Button label="Open" onPress={props.onOpen} />
        )}
      </GradientCard>
    );
  }
  return (
    <GradientCard className="gap-3">
      <Label>Tonight</Label>
      <Text variant="display" style={{ fontSize: 20 }}>
        Going out?
      </Text>
      <Text variant="muted">Start now and invite the crew on the way.</Text>
      <Button label="Start a crawl" onPress={props.onStart} />
    </GradientCard>
  );
}
