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
import { makeStyles, useLook } from './theme';

const STANCE = { contradicts: 'high', supports: 'low', context: 'soft' };

export function Sources({ claim, lookUp, onLookUp }: { claim: Mark; lookUp?: LookUp; onLookUp: (claim: Mark) => void }) {
  const s = useStyles();
  const { colorOf, type } = useLook();
  if (!lookUp) {
    return canCheck(claim) ? <Link text="Look this up in other sources" onPress={() => onLookUp(claim)} /> : null;
  }
  const { text, tone } = checkStatus(lookUp)!;
  const title = <Text style={[type.head, tone !== 'soft' && { color: colorOf(tone) }]} accessibilityLiveRegion="polite">{text}</Text>;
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

/** A quote, cut out of its page with the rest of its sentence, because that can change what it says. */
function Clip({ evidence, index }: { evidence: Evidence; index: number }) {
  const s = useStyles();
  const { C, colorOf, isTabloid, type } = useLook();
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
        {isTabloid && <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height}><Path d={edge} fill={C.paper} /></Svg>}
        <Text style={s.sentence}>
          {evidence.before}
          <Text style={[s.quote, { textDecorationColor: colorOf(STANCE[evidence.stance]) }]}>{evidence.quote}</Text>
          {evidence.after}
        </Text>
        <Text style={s.from}>
          <Text style={s.site} accessibilityRole={href ? 'link' : undefined} onPress={href ? () => Linking.openURL(href) : undefined}>
            {evidence.site}
          </Text>
          {!!about && `, ${about}`}
        </Text>
      </View>
      <Text style={type.body}>
        <Text style={[type.bold, { color: colorOf(STANCE[evidence.stance]) }]}>{stanceLabel(evidence)}. </Text>{evidence.note}
      </Text>
    </Animated.View>
  );
}

/** The outline of a piece of paper cut out by hand with scissors. */
export function cutPath(width: number, height: number, random: () => number): string {
  const nick = () => 1.5 + random() * 1.5;
  const points = [
    [nick(), nick()], [width * 0.38, nick()], [width * 0.72, nick()], [width - nick(), nick()], [width - nick(), height * 0.55],
    [width - nick(), height - nick()], [width * 0.64, height - nick()], [width * 0.27, height - nick()], [nick(), height - nick()],
  ];
  return `M${points.map(point => point.join(' ')).join('L')}Z`;
}

const useStyles = makeStyles(({ C, F, isTabloid, type }) => ({
  section: { gap: 10 },
  clip: { gap: 8, marginTop: 4 },
  paper: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 13, gap: 8, minHeight: 60, backgroundColor: isTabloid ? undefined : C.paper },
  sentence: { ...type.body, lineHeight: 25, color: C.soft },
  quote: { color: C.ink, textDecorationLine: 'underline' },
  from: { ...type.soft, fontSize: 14 },
  site: { fontFamily: F.bold, color: C.ink, textDecorationLine: 'underline' },
}));
