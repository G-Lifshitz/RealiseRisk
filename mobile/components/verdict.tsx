import { Pressable, Text, View } from 'react-native';

import type { LookUp, Mark, Result } from '@/lib/analyze';
import { checksSummary, checkStatus, findingAmount, ratingAfter } from '@/lib/ui/checks';
import { headline, levelLabel, ratingNote, typeLabel } from '@/lib/ui/marks';
import { rng, strokesFor } from '@/lib/ui/pen';

import { Grow } from './grow';
import { Paper } from './paper';
import { Drawn, Strokes } from './strokes';
import { makeStyles, useLook } from './theme';

interface Props {
  status: string;
  isWaiting: boolean;
  result: Result | null; // null until the marks are done
  isSample: boolean;
  claims: Mark[];
  lookUps: Record<string, LookUp>;
  cost: { label: string; amount: string } | null;
  openKey: string | null;
  isChecked: (claim: Mark) => boolean;
  onToggle: (key: string) => void;
}

/** A front page has the rating as its headline and the claims below. On a receipt the rating is the total. */
export function Verdict({ status, isWaiting, result, isSample, claims, lookUps, cost, openKey, isChecked, onToggle }: Props) {
  const s = useStyles();
  const { C, colorOf, isTabloid, type } = useLook();
  const checks = Object.values(lookUps);
  const risk = result && ratingAfter(result.overall_risk, checks) as Result['overall_risk'];
  const note = risk && ratingNote(risk);
  const summary = checksSummary(checks);
  const color = !risk ? C.ink : isTabloid && risk.level === 'high' ? C.accent : colorOf(risk.level);
  const rating = (
    <Grow open={result !== null}>
      {result && risk && (
        <View style={s.rating}>
          <View style={s.total}>
            {!isTabloid && <Text style={s.headline} importantForAccessibility="no" accessibilityElementsHidden>Total</Text>}
            <Text style={[s.headline, { color }]} accessibilityRole="header">{headline(risk)}</Text>
          </View>
          {!!note && <Text style={[type.soft, s.ratingNote]}>{note}</Text>}
          <Text style={[type.body, s.summary]}>{result.summary}</Text>
        </View>
      )}
    </Grow>
  );
  const items = claims.map((claim, i) => (
    <Claim key={claim.key} claim={claim} index={i} lookUp={lookUps[claim.key]} isOpen={openKey === claim.key}
      isChecked={isChecked(claim)} onPress={() => onToggle(claim.key)} />
  ));
  return (
    <Paper torn={!isWaiting} style={isWaiting && s.waiting}>
      {!result && <Text style={[s.status, isWaiting && isTabloid && s.onRed]} accessibilityLiveRegion="polite">{status}</Text>}
      {isTabloid && rating}
      {items.length > 0 && (isTabloid ? <FrontPage items={items} /> : <View>{items}</View>)}
      {!isTabloid && rating}
      {!!summary && <Text style={[type.soft, s.note]} accessibilityLiveRegion="polite">{summary}</Text>}
      {cost && (isTabloid ? <Text style={[type.soft, s.cost]}>{cost.label}: {cost.amount}</Text> : (
        <View style={[s.listed, s.cost]} accessible>
          <Text style={type.soft}>{cost.label}</Text>
          <View style={s.dots} />
          <Text style={type.soft}>{cost.amount}</Text>
        </View>
      ))}
      <Grow open={result !== null && isSample}>
        <Text style={[type.soft, s.note]}>This is a sample result, written in advance.</Text>
      </Grow>
    </Paper>
  );
}

/** The first claim leads, and the others share the page below it in two columns. */
function FrontPage({ items: [lead, ...others] }: { items: React.ReactNode[] }) {
  const s = useStyles();
  const rows = Array.from({ length: Math.ceil(others.length / 2) }, (_, i) => others.slice(i * 2, i * 2 + 2));
  return (
    <View style={s.page}>
      {lead}
      {rows.map((row, i) => (
        <View key={i} style={s.row}>
          <View style={s.column}>{row[0]}</View>
          <View style={[s.column, row[1] ? s.second : undefined]}>{row[1]}</View>
        </View>
      ))}
    </View>
  );
}

function Claim({ claim, index, lookUp, isOpen, isChecked, onPress }: {
  claim: Mark; index: number; lookUp?: LookUp; isOpen: boolean; isChecked: boolean; onPress: () => void;
}) {
  const s = useStyles();
  const { C, colorOf, isTabloid, type } = useLook();
  const found = checkStatus(lookUp);
  const isLead = isTabloid && index === 0;
  const harm = `${levelLabel(claim.type)} harm, ${typeLabel(claim).toLowerCase()}${isChecked ? ', checked by you' : ''}`;
  const [name, amount] = lookUp?.state === 'done' ? findingAmount(lookUp.result) : [found?.text, ''];
  const slab = !found || found.tone === 'soft' ? C.ink : found.tone === 'high' ? C.accent : colorOf(found.tone);
  return (
    <Pressable
      style={s.claim} onPress={onPress} accessibilityRole="button" accessibilityState={{ expanded: isOpen }}
      accessibilityLabel={[claim.claim_text, found?.text, harm].filter(Boolean).join('. ')}
    >
      {isTabloid && found && (
        <View style={[s.slab, isLead && s.leadSlab, { backgroundColor: slab }]}>
          <Text style={[s.slabText, isLead && s.leadSlabText]}>{found.text}</Text>
        </View>
      )}
      <Text style={[type.body, s.words, isLead && s.leadWords]}>{claim.claim_text}</Text>
      <View style={[s.harm, isTabloid && !isLead && s.stacked]}>
        <View style={s.key}>
          <Drawn width={34} height={10}>
            <Strokes paths={strokesFor(claim.type, 34, 8, rng(claim.number + 2)) as string[]} width={34} height={10} color={colorOf(claim.type)} />
          </Drawn>
        </View>
        <Text style={[type.soft, s.small]}>{harm}</Text>
      </View>
      {!isTabloid && found && (
        <View style={s.listed}>
          <Text style={type.body}>{name}</Text>
          <View style={s.dots} />
          <Text style={[type.bold, found.tone === 'high' && s.stands]}>{amount}</Text>
        </View>
      )}
    </Pressable>
  );
}

const useStyles = makeStyles(({ C, F, isTabloid, type }) => ({
  waiting: { paddingBottom: 6, backgroundColor: isTabloid ? C.accent : C.paper },
  status: { ...type.head, ...(isTabloid && { fontSize: 46, lineHeight: 48 }), marginBottom: 12 },
  onRed: { color: '#fff' },
  rating: { paddingBottom: 14 },
  total: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: isTabloid ? 0 : 14 },
  headline: isTabloid ? { ...type.head, fontSize: 74, lineHeight: 76 } : { ...type.head, fontSize: 22, lineHeight: 30 },
  ratingNote: { textAlign: isTabloid ? 'left' : 'right' },
  summary: { marginTop: 10 },
  note: { marginTop: 10 },
  cost: { marginTop: isTabloid ? 6 : 10 },

  page: { borderTopWidth: 3, borderColor: C.ink, paddingTop: 14, gap: 18 },
  row: { flexDirection: 'row' },
  column: { flex: 1, paddingRight: 12 },
  second: { borderLeftWidth: 1, borderColor: C.ink, paddingLeft: 14, paddingRight: 0 },
  claim: isTabloid ? {} : { paddingBottom: 12, marginBottom: 12, borderBottomWidth: 1, borderStyle: 'dashed', borderColor: C.rule },
  slab: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingTop: 2, paddingBottom: 1, marginBottom: 7 },
  slabText: { fontFamily: F.head, fontSize: 20, lineHeight: 24, color: '#fff', textTransform: 'uppercase' },
  leadSlab: { paddingHorizontal: 9, paddingTop: 3 },
  leadSlabText: { fontSize: 26, lineHeight: 30 },
  words: isTabloid ? { fontSize: 15, lineHeight: 21 } : { fontFamily: F.medium },
  leadWords: { fontFamily: F.medium, fontSize: 18, lineHeight: 25 },
  harm: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 3 },
  small: { fontSize: 13.5, lineHeight: 19, flexShrink: 1 },
  key: { width: 34, height: 10 },
  listed: { flexDirection: 'row', alignItems: 'flex-end', gap: 7, marginTop: 4 },
  dots: { flex: 1, height: 8, marginBottom: 6, borderBottomWidth: 1.5, borderStyle: 'dotted', borderColor: '#888' },
  stands: { backgroundColor: '#ffd84a' },
}));
