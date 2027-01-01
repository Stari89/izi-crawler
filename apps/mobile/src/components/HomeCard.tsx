import { X } from 'lucide-react-native';
import { View } from 'react-native';

import { IconButton } from '@/components/IconButton';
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
  // The person asked to join a crawl and nobody has answered. `line` says who they wait for.
  // `note` is why nothing can be done now, or what the last try came to.
  | {
      state: 'waiting';
      name: string;
      crawlLine: string | null;
      line: string;
      note?: string | null;
      disabled?: boolean;
      onOpen: () => void;
      onCancel: () => void;
    }
  | {
      state: 'declined';
      name: string;
      crawlLine: string | null;
      note?: string | null;
      disabled?: boolean;
      onAskAgain: () => void;
      onClose: () => void;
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
  if (props.state === 'waiting') {
    return (
      <GradientCard className="gap-3">
        <Label>You asked to join</Label>
        <Text variant="display" style={{ fontSize: 20 }} numberOfLines={2}>
          {props.name}
        </Text>
        {props.crawlLine !== null && <Text variant="muted">{props.crawlLine}</Text>}
        <Text>{props.line}</Text>
        <View className="gap-2">
          <Button label="Open" onPress={props.onOpen} />
          <Button
            label="Cancel"
            variant="outline"
            disabled={props.disabled}
            onPress={props.onCancel}
          />
        </View>
        {props.note != null && <Text variant="muted">{props.note}</Text>}
      </GradientCard>
    );
  }
  if (props.state === 'declined') {
    return (
      <GradientCard className="gap-3">
        <View className="flex-row items-center justify-between gap-3">
          <Label>You were not let in</Label>
          <IconButton icon={X} label="Close" disabled={props.disabled} onPress={props.onClose} />
        </View>
        <Text variant="display" style={{ fontSize: 20 }} numberOfLines={2}>
          {props.name}
        </Text>
        {props.crawlLine !== null && <Text variant="muted">{props.crawlLine}</Text>}
        <Button label="Ask again" disabled={props.disabled} onPress={props.onAskAgain} />
        {props.note != null && <Text variant="muted">{props.note}</Text>}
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
