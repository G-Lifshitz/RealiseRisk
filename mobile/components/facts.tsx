import { Text, View } from 'react-native';

import type { Doc, LookUp } from '@/lib/analyze';
import { factsFor } from '@/lib/ui/marks';

import { Strokes } from './strokes';
import { makeStyles, useLook } from './theme';

const CARET = ['M1 10.500C3.500 7 5 4 6.300 1 7.800 4.200 9.500 7.300 12 10'];

/** Things a reader would expect to find, inserted with a caret as an editor would. */
export function Missing({ items }: { items: string[] }) {
  const s = useStyles();
  const { C } = useLook();
  return (
    <View style={s.missing}>
      {items.map(item => (
        <View key={item} style={s.item}>
          <View style={s.caret}><Strokes paths={CARET} width={13} height={11} color={C.high} thickness={2} /></View>
          <Text style={s.absent}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

/** What is about the whole text and not one passage. */
export function Facts({ doc, lookUps }: { doc: Doc; lookUps: Record<string, LookUp> }) {
  const s = useStyles();
  const { type } = useLook();
  const facts = factsFor(doc, new Map(Object.entries(lookUps))) as { title: string; answer?: string; items: string[] }[];
  return (
    <View style={s.facts}>
      {facts.map(({ title, answer, items }, i) => (
        <View key={i}>
          <Text style={type.title} accessibilityRole="header">{title}</Text>
          {!!answer && <Text style={type.bold}>{answer}</Text>}
          {items.map((item, j) => <Text key={j} style={[type.soft, s.line]}>{item}</Text>)}
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles(({ C, F, type }) => ({
  missing: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 4, paddingBottom: 14 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  caret: { width: 13, height: 11 },
  absent: { ...type.body, fontFamily: F.medium, color: C.high },
  facts: { gap: 22, marginTop: 30 },
  line: { marginTop: 4 },
}));
