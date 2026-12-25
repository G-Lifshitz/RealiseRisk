import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { LookUp, Mark, Result } from '@/lib/analyze';
import { checksSummary, checkStatus, ratingAfter } from '@/lib/ui/checks';
import { confidence, headline, levelLabel, typeLabel } from '@/lib/ui/marks';
import { rng, rule, strokesFor, wave } from '@/lib/ui/pen';

import { Grow } from './grow';
import { Drawn, Strokes } from './strokes';
import { COLORS, colorOf, FONTS, PAD, type } from './theme';

interface Props {
  status: string;
  result: Result | null; // null until the marks are done
  isSample: boolean;
  claims: Mark[];
  lookUps: Record<string, LookUp>;
  openKey: string | null;
  isChecked: (claim: Mark) => boolean;
  onToggle: (key: string) => void;
}

export function Verdict({ status, result, isSample, claims, lookUps, openKey, isChecked, onToggle }: Props) {
  const checks = Object.values(lookUps);
  const risk = result && ratingAfter(result.overall_risk, checks) as Result['overall_risk'];
  const summary = checksSummary(checks);
  return (
    <View style={s.verdict}>
      {!result && <Text style={s.status} accessibilityLiveRegion="polite">{status}</Text>}
      <Grow open={result !== null}>
        {result && risk && (
          <View style={s.rating}>
            <Headline key={risk.level} risk={risk} />
            <Text style={type.soft}>{confidence(risk)}</Text>
            <Text style={[type.body, s.summary]}>{result.summary}</Text>
          </View>
        )}
      </Grow>
      <View style={s.tally}>
        {claims.map(claim => {
          const found = checkStatus(lookUps[claim.key]);
          return (
            <Pressable
              key={claim.key} style={s.item} hitSlop={6} onPress={() => onToggle(claim.key)}
              accessibilityRole="button" accessibilityState={{ expanded: openKey === claim.key }}
              accessibilityLabel={[`${levelLabel(claim.type)} harm`, typeLabel(claim), found?.text].filter(Boolean).join(', ')}
            >
              <View style={s.key}>
                <Drawn width={34} height={10}>
                  <Strokes paths={strokesFor(claim.type, 34, 8, rng(claim.number + 2)) as string[]} width={34} height={10} color={colorOf(claim.type)} />
                </Drawn>
              </View>
              <Text style={type.body}>
                {levelLabel(claim.type)}{isChecked(claim) && <Text style={type.soft}>, checked by you</Text>}
                {found && <Text style={{ color: found.tone === 'soft' ? COLORS.soft : colorOf(found.tone) }}>{'  '}{found.text}</Text>}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {!!summary && <Text style={[type.soft, s.note]} accessibilityLiveRegion="polite">{summary}</Text>}
      <Grow open={result !== null && isSample}>
        <Text style={[type.soft, s.note]}>This is a sample result, written in advance.</Text>
      </Grow>
    </View>
  );
}

function Headline({ risk }: { risk: Result['overall_risk'] }) {
  const [width, setWidth] = useState(0);
  const paths = {
    high: [wave(0, width, 5, rng(9))],
    medium: [rule(0, width, 3, rng(4), 0.8), rule(4, width - 3, 9, rng(8), 0.8)],
  }[risk.level] ?? [rule(0, width, 5, rng(3), 1)];
  return (
    <View style={s.headline}>
      <Text style={s.headlineText} accessibilityRole="header" onLayout={e => setWidth(e.nativeEvent.layout.width)}>{headline(risk)}</Text>
      <View style={s.underline}>
        {width > 0 && (
          <Drawn delay={300} duration={620} width={width} height={12}>
            <Strokes paths={paths} width={width} height={12} color={colorOf(risk.level)} thickness={3} />
          </Drawn>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  verdict: { paddingHorizontal: PAD, paddingBottom: 20 },
  status: { fontFamily: FONTS.text, fontSize: 19, lineHeight: 28, color: COLORS.soft },
  rating: { paddingBottom: 12 },
  headline: { alignSelf: 'flex-start', paddingBottom: 14 },
  headlineText: { fontFamily: FONTS.headline, fontSize: 36, lineHeight: 44, letterSpacing: -0.8, color: COLORS.ink },
  underline: { position: 'absolute', left: 0, bottom: 4, height: 12 },
  summary: { marginTop: 10 },
  tally: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 8, minHeight: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  key: { width: 34, height: 10 },
  note: { marginTop: 10 },
});
