import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Kind } from '@/lib/analyze';
import { rng, rule } from '@/lib/ui/pen';

import { Drawn, Strokes } from './strokes';
import { COLORS, FONTS, PAD } from './theme';

const LABELS: [Kind, string][] = [['text', 'Text'], ['url', 'Link'], ['image', 'Image']];

/** What to check. The chosen one is underlined by hand. */
export function Kinds({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  return (
    <View style={s.kinds} accessibilityRole="radiogroup">
      {LABELS.map(([id, label], i) => (
        <Choice key={id} label={label} on={id === kind} seed={5 + i} onPress={() => onChange(id)} />
      ))}
    </View>
  );
}

function Choice({ label, on, seed, onPress }: { label: string; on: boolean; seed: number; onPress: () => void }) {
  const [width, setWidth] = useState(0);
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="radio" accessibilityState={{ checked: on }}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Text style={[s.label, on && { color: COLORS.ink }]}>{label}</Text>
      <View style={s.line}>
        {width > 0 && (
          <Drawn on={on} duration={280} width={width} height={6}>
            <Strokes paths={[rule(0, width, 3, rng(seed), 1)]} width={width} height={6} color={COLORS.amber} thickness={2.4} />
          </Drawn>
        )}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  kinds: { flexDirection: 'row', gap: 26, paddingHorizontal: PAD, paddingBottom: 18 },
  label: { fontFamily: FONTS.text, fontSize: 19, lineHeight: 28, color: COLORS.soft },
  line: { height: 6 },
});
