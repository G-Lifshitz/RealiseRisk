import { Pressable, Text, View } from 'react-native';

import type { LookUp, Mark } from '@/lib/analyze';
import { checkLine, typeLabel } from '@/lib/ui/marks';

import { Link } from './link';
import { Sources } from './sources';
import { Drawn, Strokes } from './strokes';
import { makeStyles, useLook } from './theme';

const TICK = ['M2 9C4 11 6 13 7.500 16 10 9 13 4 18 -1'];
const NOTE = {
  ai: 'Common in AI-written text, but people write this way too. Weak evidence on its own.',
  pressure: 'Wording like this pushes you to react before you check.',
};

interface Props {
  mark: Mark;
  lookUp?: LookUp;
  onLookUp: (claim: Mark) => void;
  ticked: Set<string>;
  onTick: (id: string) => void;
  onClose: () => void;
}

/** What lies between the two pieces of paper when a passage is opened. */
export function Details({ mark, lookUp, onLookUp, ticked, onTick, onClose }: Props) {
  const s = useStyles();
  const { colorOf, type } = useLook();
  if (mark.kind !== 'claim') {
    return (
      <View style={[s.part, s.header]}>
        <Text style={[type.body, s.fill]}><Text style={type.bold}>{mark.name}. </Text>{NOTE[mark.kind]}</Text>
        <Link text="Close" onPress={onClose} />
      </View>
    );
  }
  const signals = [...mark.risk_signals, ...mark.also];
  const steps = mark.recommended_verification_steps;
  return (
    <View style={s.part}>
      <View style={s.header}>
        <Text style={[type.title, s.fill]}>
          {typeLabel(mark)}, <Text style={{ color: colorOf(mark.type) }}>{mark.type} potential harm</Text>
        </Text>
        <Link text="Close" onPress={onClose} />
      </View>
      {mark.claim_text !== mark.quote && <Text style={type.body}>{mark.claim_text}</Text>}
      <Sources claim={mark} lookUp={lookUp} onLookUp={onLookUp} />
      {signals.length
        ? <List title="Why it is marked" items={signals} />
        : <List title="No risk signals" items={['Nothing about this claim stands out.']} />}
      <List title="What is missing" items={mark.missing_context} />
      <View style={s.section}>
        {steps.length > 0 && <Text style={type.bold}>How to check it</Text>}
        {steps.map((step, i) => {
          const id = `${mark.key}-${i}`;
          return <Step key={id} text={step} done={ticked.has(id)} onPress={() => onTick(id)} />;
        })}
        <Text style={type.soft}>{checkLine(mark)}</Text>
      </View>
    </View>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  const s = useStyles();
  const { type } = useLook();
  if (!items.length) return null;
  return (
    <View style={s.section}>
      <Text style={type.bold}>{title}</Text>
      {items.map((item, i) => <Text key={i} style={type.body}>{item}</Text>)}
    </View>
  );
}

function Step({ text, done, onPress }: { text: string; done: boolean; onPress: () => void }) {
  const s = useStyles();
  const { C, type } = useLook();
  return (
    <Pressable style={s.step} onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: done }}>
      <View style={s.box}>
        <Drawn on={done} duration={240} width={20} height={20}>
          <Strokes paths={TICK} width={20} height={20} color={C.accent} thickness={3} />
        </Drawn>
      </View>
      <Text style={[type.body, s.fill, done && { color: C.soft }]}>{text}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(({ C, pad }) => ({
  part: { backgroundColor: C.between, paddingHorizontal: pad, paddingTop: 22, paddingBottom: 26, gap: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 },
  fill: { flex: 1 },
  section: { gap: 6 },
  step: { flexDirection: 'row', gap: 12, paddingVertical: 4 },
  box: { width: 20, height: 20, marginTop: 2, borderWidth: 1.5, borderColor: C.edge, backgroundColor: C.paper },
}));
