import { ArrowLeftRight, Undo2 } from 'lucide-react-native';
import { useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';

import type { Stop } from '@/sample';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

const MAX_PHOTOS_SHOWN = 6;
const MAX_AVATARS = 5;
const PHOTO_GAP = 8;

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <Card className="flex-1">
      <Text variant="label">{label}</Text>
      <Text style={{ fontFamily: fonts.display, fontSize: 18, marginTop: 6 }}>{value}</Text>
    </Card>
  );
}

// One visit by the crawl to a venue. Only the member who checked in and the admin can change it.
export function StopDetails({ stop, canChange }: { stop: Stop; canChange: boolean }) {
  const photoCount = stop.photoCount ?? 0;
  const shown = Math.min(photoCount, MAX_PHOTOS_SHOWN);
  const crew = stop.checkedInBy ?? [];
  const [gridWidth, setGridWidth] = useState(0);
  const tileSize = Math.floor((gridWidth - 2 * PHOTO_GAP) / 3);
  const onGridLayout = (e: LayoutChangeEvent) => setGridWidth(e.nativeEvent.layout.width);
  const extra = crew.length - MAX_AVATARS;
  return (
    <View style={{ gap: 12 }}>
      {stop.arrivedAt ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Tile label="Arrived" value={stop.arrivedAt} />
          {stop.duration ? (
            <Tile label={stop.state === 'current' ? 'So far' : 'Stayed'} value={stop.duration} />
          ) : null}
        </View>
      ) : (
        <Card>
          <Text variant="muted">Not visited yet</Text>
        </Card>
      )}
      <Card>
        {crew.length > 0 ? (
          <>
            <Text variant="label">{`Checked in · ${crew.length}`}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 9 }}>
              <View style={{ flexDirection: 'row' }}>
                {crew.slice(0, MAX_AVATARS).map((name, i) => (
                  <View key={`${name}-${i}`} style={{ marginLeft: i === 0 ? 0 : -8 }}>
                    <Avatar name={name} size="sm" testID="stop-avatar" />
                  </View>
                ))}
                {extra > 0 ? (
                  <View
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={{
                      marginLeft: -8,
                      width: 26,
                      height: 26,
                      borderRadius: 13,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.cardRaised,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: fonts.bodyBold,
                        fontSize: 10.5,
                        color: colors.foreground,
                      }}
                    >{`+${extra}`}</Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={2} style={{ flex: 1, fontSize: 13.5 }}>
                {crew.join(', ')}
              </Text>
            </View>
            {stop.madeBy ? (
              <Text variant="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
                {`Checked in by ${stop.madeBy}`}
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <Text variant="label">Checked in</Text>
            <Text variant="muted" style={{ marginTop: 6 }}>
              Nobody yet
            </Text>
          </>
        )}
      </Card>
      <Text variant="label" style={{ marginTop: 6 }}>
        {photoCount > 0 ? `Photos · ${photoCount}` : 'Photos'}
      </Text>
      {shown === 0 ? (
        <Text variant="muted">No photos</Text>
      ) : (
        <View
          testID="stop-photo-grid"
          onLayout={onGridLayout}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: PHOTO_GAP }}
        >
          {gridWidth > 0
            ? Array.from({ length: shown }, (_, index) => (
                <View
                  key={index}
                  testID="stop-photo"
                  style={{
                    width: tileSize,
                    height: tileSize,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.cardRaised,
                  }}
                />
              ))
            : null}
        </View>
      )}
      {canChange ? (
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
          <View style={{ flex: 1 }}>
            <Button
              size="sm"
              variant="outline"
              gradientIcon
              icon={ArrowLeftRight}
              label="Change venue"
              onPress={() => {}}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              size="sm"
              variant="outline"
              gradientIcon
              icon={Undo2}
              label="Undo check-in"
              onPress={() => {}}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
