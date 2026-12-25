// What other sources say about a claim: an offer to look, the wait, or the quotes that were found.
import { useEffect, useMemo, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { Evidence, LookUp, Mark } from '@/lib/analyze';
import {
  canCheck, checkedLine, checkStatus, kindLabel, quoteLink, shortDate, sortedEvidence, stanceLabel,
} from '@/lib/ui/checks';
import { hash, rng } from '@/lib/ui/pen';

import { Link } from './link';
import { COLORS, colorOf, FONTS, type } from './theme';

const PAPER = '#ebe3d2';
const LINE = { contradicts: '#c4382b', supports: '#1f7f4c', context: '#8a7b60' };
const STANCE = { contradicts: COLORS.high, supports: COLORS.low, context: COLORS.soft };

export function Sources({ claim, lookUp, onLookUp }: { claim: Mark; lookUp?: LookUp; onLookUp: (claim: Mark) => void }) {
  if (!lookUp) {
    return canCheck(claim) ? <Link text="Look this up in other sources" onPress={() => onLookUp(claim)} /> : null;
  }
  const { text, tone } = checkStatus(lookUp)!;
  const title = <Text style={[type.title, tone !== 'soft' && { color: colorOf(tone) }]} accessibilityLiveRegion="polite">{text}</Text>;
  if (lookUp.state === 'busy') return title;
  if (lookUp.state === 'failed') {
    return (
      <View style={s.section}>
        {title}
        <Text style={type.soft}>{lookUp.message}</Text>
        <Link text="Try again" onPress={() => onLookUp(claim)} />
      </View>
    );
  }
  const { result } = lookUp;
  const notes = [checkedLine(result), ...result.limits.map(limit => limit.replace(/([^.])$/, '$1.'))];
  return (
    <View style={s.section}>
      {title}
      {!!result.summary && <Text style={type.body}>{result.summary}</Text>}
      {(sortedEvidence(result) as Evidence[]).map((evidence, i) => <Clip key={i} evidence={evidence} index={i} />)}
      <Text style={type.soft}>{notes.join(' ')}</Text>
    </View>
  );
}

/** A quote, cut out of its page. */
function Clip({ evidence, index }: { evidence: Evidence; index: number }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const still = useReducedMotion();
  const laid = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    laid.value = withDelay(120 + index * 90, withTiming(1, { duration: 550, easing: Easing.bezier(0.22, 0.8, 0.24, 1) }));
  }, [index, laid]);
  const slide = useAnimatedStyle(() => ({
    opacity: Math.min(1, laid.value * 5),
    transform: [{ translateX: (1 - laid.value) * 60 }, { rotate: `${(1 - laid.value) * 2}deg` }],
  }));
  const edge = useMemo(() => cutPath(size.width, size.height, rng(hash(evidence.url) + index)), [evidence.url, index, size]);
  const about = [kindLabel(evidence), evidence.date && shortDate(evidence.date)].filter(Boolean).join(', ');
  const href = quoteLink(evidence);
  return (
    <Animated.View style={[s.clip, slide]}>
      <View style={s.paper} onLayout={e => setSize(e.nativeEvent.layout)}>
        <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height}><Path d={edge} fill={PAPER} /></Svg>
        <Text style={[s.quote, { textDecorationColor: LINE[evidence.stance] }]}>{evidence.quote}</Text>
        <Text style={s.from}>
          <Text style={s.site} accessibilityRole={href ? 'link' : undefined} onPress={href ? () => Linking.openURL(href) : undefined}>
            {evidence.site}
          </Text>
          {!!about && `, ${about}`}
        </Text>
      </View>
      <Text style={type.body}>
        <Text style={[type.bold, { color: STANCE[evidence.stance] }]}>{stanceLabel(evidence)}. </Text>{evidence.note}
      </Text>
    </Animated.View>
  );
}

/** The outline of a piece of paper cut out by hand with scissors. */
function cutPath(width: number, height: number, random: () => number): string {
  const nick = () => 1.5 + random() * 1.5; // random() is between -1 and 1
  const points = [
    [nick(), nick()], [width * 0.38, nick()], [width * 0.72, nick()], [width - nick(), nick()], [width - nick(), height * 0.55],
    [width - nick(), height - nick()], [width * 0.64, height - nick()], [width * 0.27, height - nick()], [nick(), height - nick()],
  ];
  return `M${points.map(point => point.join(' ')).join('L')}Z`;
}

const s = StyleSheet.create({
  section: { gap: 10 },
  clip: { gap: 8, marginTop: 4 },
  paper: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 13, gap: 8, minHeight: 60 },
  quote: { fontFamily: FONTS.text, fontSize: 17, lineHeight: 26, color: '#1d1914', textDecorationLine: 'underline' },
  from: { fontFamily: FONTS.ui, fontSize: 16, lineHeight: 22, color: '#5a5142' },
  site: { fontFamily: FONTS.uiBold, color: '#1d1914', textDecorationLine: 'underline' },
});
