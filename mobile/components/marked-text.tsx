// The checked text, one row per line, so the paper can part between lines. The marks are drawn on the rows.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, SharedValue, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming,
} from 'react-native-reanimated';

import type { Doc, LookUp, Mark } from '@/lib/analyze';
import { hash, rng, strokesFor } from '@/lib/ui/pen';

import { Details } from './claim-details';
import { Grow } from './grow';
import { LineMeasurer, Range } from './line-measurer';
import { Strokes } from './strokes';
import { COLORS, colorOf, FONTS, PAD, type, useTextSize } from './theme';

const RTL = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
const ROOM = 12; // marks reach a little outside their line

/** waiting: reads slowly and never finishes. marking: goes through with the pen. done: marks can be opened. */
export type Phase = 'waiting' | 'marking' | 'done';

interface Piece { text: string; mark?: Mark; first: boolean; last: boolean }
interface TextProps {
  doc: Doc;
  phase: Phase;
  openKey: string | null;
  ticked: Set<string>;
  lookUps: Record<string, LookUp>;
  onLookUp: (claim: Mark) => void;
  onToggle: (key: string | null) => void;
  onTick: (id: string) => void;
  onMark: (mark: Mark) => void;
  onMarked: () => void;
  /** Called when a passage opens, to bring it into view. */
  onOpened: (passage: View) => void;
}

export function MarkedText(props: TextProps) {
  const { doc, phase, openKey, onToggle, onMark, onMarked, onOpened } = props;
  const { fontSize, lineHeight } = useTextSize();
  const style = useMemo(() => ({ fontFamily: FONTS.text, fontSize, lineHeight }), [fontSize, lineHeight]);
  const rtl = RTL.test(doc.text);
  const [ranges, setRanges] = useState<Range[] | null>(null);
  const [lengths, setLengths] = useState<number[] | null>(null);
  const measured = useRef<number[]>([]);
  const passages = useRef(new Map<string, View>());
  const at = useSharedValue(0); // how far the text is read, as if all its lines were one
  const still = useReducedMotion();

  // The text view reports its lines again after every change of width.
  const takeRanges = useCallback((next: Range[]) => setRanges(old => {
    if (JSON.stringify(old) === JSON.stringify(next)) return old;
    measured.current = [];
    setLengths(null);
    return next;
  }), []);

  const lines = useMemo(() => (ranges ?? []).map(range => (range ? piecesOf(doc, range) : [])), [doc, ranges]);
  const count = lines.filter(pieces => pieces.length).length;
  const takeLength = useCallback((line: number, width: number) => {
    measured.current[line] = width;
    if (Object.keys(measured.current).length === count) setLengths([...measured.current]);
  }, [count]);

  const offsets = useMemo(() => {
    const starts: number[] = [];
    let sum = 0;
    lines.forEach((_, i) => {
      starts.push(sum);
      sum += lengths?.[i] ?? 0;
    });
    return { starts, total: sum };
  }, [lengths, lines]);

  const report = useRef({ onMark, onMarked });
  useEffect(() => { report.current = { onMark, onMarked }; });

  useEffect(() => {
    if (phase === 'done') return;
    if (phase === 'marking' && !doc.text) return report.current.onMarked();
    if (!lengths) return;
    const { total } = offsets;
    if (phase === 'waiting') {
      const seconds = Math.min(24, Math.max(6, total / 420)) * 5;
      at.value = withTiming(total * 0.97, { duration: seconds * 1000, easing: Easing.out(Easing.exp) });
      return () => cancelAnimation(at);
    }
    const found = doc.marks.filter(mark => mark.kind === 'claim');
    if (still) {
      at.value = total;
      found.forEach(mark => report.current.onMark(mark));
      report.current.onMarked();
      return;
    }
    // Slowly over claims, quickly over the rest.
    const steps: { to: number; time: number; mark?: Mark }[] = [];
    lines.forEach((pieces, i) => {
      const all = pieces.reduce((sum, piece) => sum + piece.text.length, 0);
      let read = 0;
      for (const { text, mark, last } of pieces) {
        read += text.length;
        const width = (text.length / all) * lengths[i];
        const time = width * (!mark ? 0.62 : mark.kind === 'claim' ? 1.55 : 1.2);
        steps.push({ to: offsets.starts[i] + (read / all) * lengths[i], time, mark: last ? mark : undefined });
      }
    });
    const sum = steps.reduce((ms, step) => ms + step.time, 0);
    const pace = Math.min(3400, Math.max(1500, sum)) / sum;
    let elapsed = 0;
    const timers = steps.flatMap(({ time, mark }) => {
      elapsed += time * pace;
      return mark?.kind === 'claim' ? [setTimeout(() => report.current.onMark(mark), elapsed)] : [];
    });
    timers.push(setTimeout(() => report.current.onMarked(), elapsed + 120));
    at.value = 0;
    at.value = withSequence(...steps.map(({ to, time }) => withTiming(to, { duration: time * pace, easing: Easing.linear })));
    return () => {
      timers.forEach(clearTimeout);
      cancelAnimation(at);
    };
  }, [at, doc, lengths, lines, offsets, phase, still]);

  useEffect(() => {
    if (openKey === null) return;
    const timer = setTimeout(() => {
      const passage = passages.current.get(openKey);
      if (passage) onOpened(passage);
    }, still ? 40 : 320);
    return () => clearTimeout(timer);
  }, [onOpened, openKey, still]);

  const register = useCallback((key: string, node: View | null) => {
    if (node) passages.current.set(key, node);
    else passages.current.delete(key);
  }, []);
  const partFor = (mark: Mark) => (
    <Grow key={mark.key} open={openKey === mark.key} style={s.part}>
      <Details
        mark={mark} lookUp={props.lookUps[mark.key]} onLookUp={props.onLookUp}
        ticked={props.ticked} onTick={props.onTick} onClose={() => onToggle(null)}
      />
    </Grow>
  );

  return (
    <View style={!doc.text && s.empty}>
      <LineMeasurer text={doc.text} style={style} onLines={takeRanges} />
      {!doc.text && phase === 'waiting' && <BlinkingCaret height={lineHeight * 0.72} />}
      {lines.map((pieces, i) => (
        <View key={i}>
          <Line
            pieces={pieces} index={i} style={style} rtl={rtl} phase={phase} at={at} openKey={openKey}
            offset={offsets.starts[i]} length={lengths?.[i] ?? 0}
            onLength={takeLength} onToggle={onToggle} register={register}
          />
          {phase === 'done' && pieces.map(({ mark, last }) => mark && last && partFor(mark))}
        </View>
      ))}
      {phase === 'done' && doc.loose.length > 0 && (
        <Text style={[type.soft, s.looseTitle]}>
          {doc.marks.length ? 'Also claimed, without exact words to mark' : 'Claims'}
        </Text>
      )}
      {phase === 'done' && doc.loose.map(claim => (
        <View key={claim.key}>
          <Pressable
            ref={node => register(claim.key, node)} style={s.loose} onPress={() => onToggle(claim.key)}
            accessibilityRole="button" accessibilityState={{ expanded: openKey === claim.key }}
          >
            <Text style={[s.number, { color: colorOf(claim.type) }]}>{claim.number}</Text>
            <Text style={[s.looseText, { textDecorationColor: colorOf(claim.type) }]}>{claim.claim_text}</Text>
          </Pressable>
          {partFor(claim)}
        </View>
      ))}
    </View>
  );
}

/** Cut a line where its marks start and end. */
function piecesOf({ text, marks }: Doc, range: { start: number; end: number }): Piece[] {
  const pieces: Piece[] = [];
  const add = (start: number, end: number, mark?: Mark) => {
    if (start >= end) return;
    pieces.push({ text: text.slice(start, end), mark, first: start === mark?.start, last: end === mark?.end });
  };
  let at = range.start;
  for (const mark of marks) {
    const start = Math.max(mark.start, range.start);
    const end = Math.min(mark.end, range.end);
    if (start >= end) continue;
    add(at, start);
    add(start, end, mark);
    at = end;
  }
  add(at, range.end);
  return pieces;
}

interface LineProps {
  pieces: Piece[];
  index: number;
  style: { fontFamily: string; fontSize: number; lineHeight: number };
  rtl: boolean;
  phase: Phase;
  at: SharedValue<number>;
  offset: number;
  length: number;
  openKey: string | null;
  onLength: (line: number, width: number) => void;
  onToggle: (key: string) => void;
  register: (key: string, node: View | null) => void;
}

function Line({ pieces, index, style, rtl, phase, at, offset, length, openKey, onLength, onToggle, register }: LineProps) {
  const isDone = phase === 'done';
  const row = [s.row, { height: style.lineHeight }, rtl && s.rtl];
  const direction = rtl ? 'rtl' : 'ltr';
  // Plain spaces at the end of a text can lose their width, so they are replaced. These lines never wrap.
  const words = (text: string, color: string) => (
    <Text style={[style, s.words, { color, writingDirection: direction }]} allowFontScaling={false}>
      {text.replace(/\s/g, '\u00a0')}
    </Text>
  );
  const content = (color: string) => pieces.map((piece, i) => {
    if (!piece.mark) return <View key={i}>{words(piece.text, color)}</View>;
    return (
      <Passage key={i} piece={piece} line={index} height={style.lineHeight} openKey={openKey}
        onToggle={isDone ? onToggle : undefined} register={register}>
        {words(piece.text, openKey === piece.mark.key ? COLORS.ink : color)}
      </Passage>
    );
  });

  const read = useAnimatedStyle(() => {
    const done = Math.max(0, Math.min(length, at.value - offset));
    return { width: done === 0 ? 0 : done + ROOM + (done === length ? ROOM : 0) };
  });
  const caret = useAnimatedStyle(() => {
    const along = at.value - offset;
    return {
      opacity: along > 0 && along <= length ? 1 : 0,
      transform: [{ translateX: rtl ? -along : along }],
    };
  });

  if (!pieces.length) return <View style={{ height: style.lineHeight }} />;
  if (isDone) return <View style={row}>{content(openKey ? COLORS.soft : COLORS.ink)}</View>;
  // While reading, the read half lies over the unread one and is uncovered from the side reading starts on.
  const side = rtl ? 'right' : 'left';
  return (
    <View style={row}>
      <View style={[s.row, rtl && s.rtl]} onLayout={e => onLength(index, e.nativeEvent.layout.width)}>
        {words(pieces.map(piece => piece.text).join(''), COLORS.unread)}
      </View>
      <Animated.View style={[s.read, { [side]: -ROOM }, read]} aria-hidden>
        <View style={[s.row, rtl && s.rtl, s.readRow, { [side]: ROOM }]}>{content(COLORS.ink)}</View>
      </Animated.View>
      <Animated.View style={[s.caret, { [side]: 0, top: style.lineHeight * 0.14, height: style.lineHeight * 0.72 }, caret]} />
    </View>
  );
}

function Passage({ piece, line, height, openKey, onToggle, register, children }: {
  piece: Piece; line: number; height: number; openKey: string | null;
  onToggle?: (key: string) => void; register: (key: string, node: View | null) => void; children: React.ReactNode;
}) {
  const mark = piece.mark!;
  const [width, setWidth] = useState(0);
  const paths = useMemo(
    () => (width ? strokesFor(mark.type, width, height, rng(hash(mark.key + line))) as string[] : []),
    [height, line, mark, width],
  );
  const isOpen = openKey === mark.key;
  const label = mark.kind === 'claim'
    ? `Claim ${mark.number}, ${mark.type} potential harm: ${mark.claim_text}`
    : `${mark.name}: ${piece.text}`;
  return (
    <Pressable
      ref={node => { if (piece.first) register(mark.key, node); }}
      onPress={() => onToggle?.(mark.key)} disabled={!onToggle}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      accessible={piece.first} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: isOpen }}
    >
      {isOpen && <View style={s.lit} />}
      {children}
      {width > 0 && (
        <Strokes paths={paths} width={width} height={height} color={colorOf(mark.type)} thickness={mark.kind === 'pressure' ? 1.7 : 2.2} />
      )}
      {mark.kind === 'claim' && piece.first && <Text style={[s.number, s.above, { color: colorOf(mark.type) }]} allowFontScaling={false}>{mark.number}</Text>}
    </Pressable>
  );
}

function BlinkingCaret({ height }: { height: number }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const timer = setInterval(() => setOn(o => !o), 550);
    return () => clearInterval(timer);
  }, []);
  return <View style={[s.caret, { height, opacity: on ? 1 : 0 }]} />;
}

const s = StyleSheet.create({
  empty: { minHeight: 34 },
  row: { flexDirection: 'row', alignSelf: 'flex-start' },
  rtl: { flexDirection: 'row-reverse', alignSelf: 'flex-end' },
  words: { flexShrink: 0 },
  read: { position: 'absolute', top: -8, bottom: -8, overflow: 'hidden' },
  readRow: { position: 'absolute', top: 8 },
  caret: { position: 'absolute', width: 2, backgroundColor: COLORS.amber },
  lit: { position: 'absolute', left: -4, right: -4, top: 3, bottom: 2, backgroundColor: COLORS.lit },
  number: { fontFamily: FONTS.uiBold, fontSize: 13, lineHeight: 14 },
  above: { position: 'absolute', left: 0, top: -5 },
  part: { marginHorizontal: -PAD, backgroundColor: COLORS.table },
  looseTitle: { marginTop: 18 },
  loose: { flexDirection: 'row', gap: 8, alignItems: 'baseline', paddingVertical: 9 },
  looseText: { flex: 1, fontFamily: FONTS.text, fontSize: 17, lineHeight: 26, color: COLORS.ink, textDecorationLine: 'underline' },
});
