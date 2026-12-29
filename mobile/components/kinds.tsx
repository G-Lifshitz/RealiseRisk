import { Pressable, Text, View } from 'react-native';

import type { Kind } from '@/lib/analyze';

import { makeStyles } from './theme';

const LABELS: [Kind, string][] = [['text', 'Paste text'], ['url', 'Paste link'], ['image', 'Add image']];

/** The other things you can check. */
export function Kinds({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  const s = useStyles();
  return (
    <View style={s.kinds}>
      {LABELS.filter(([id]) => id !== kind).map(([id, label], i) => (
        <Pressable key={id} style={[s.choice, i > 0 && s.next]} onPress={() => onChange(id)} hitSlop={6} accessibilityRole="button">
          {({ pressed }) => <Text style={[s.label, pressed && s.pressed]}>{label}</Text>}
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = makeStyles(({ C, F, isTabloid, pad, type }) => ({
  kinds: isTabloid
    ? { flexDirection: 'row', marginHorizontal: pad, borderTopWidth: 3, borderColor: C.ink }
    : { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: pad, paddingVertical: 20 },
  choice: isTabloid ? { flex: 1, paddingVertical: 12 } : { paddingVertical: 4 },
  next: isTabloid ? { borderLeftWidth: 1, borderColor: C.ink, paddingLeft: 14 } : {},
  label: { ...type.body, fontFamily: F.medium, textDecorationLine: isTabloid ? 'none' : 'underline' },
  pressed: { color: isTabloid ? C.accent : C.soft },
}));
