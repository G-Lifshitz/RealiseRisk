// The wait, as a receipt: what is being checked comes out of the printer piece by piece, until the answer comes.
import { useEffect, useRef, useState } from 'react';
import { Image, LayoutChangeEvent, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { pauseAfter } from '@/lib/ui/cuttings';

import type { Piece } from './pile';
import { makeStyles } from './theme';

const ROOM = 7; // pieces on the paper at the same time
const HEIGHT = 360;
const STEP = 9; // the paper moves this far at a time

export function Printer({ pieces }: { pieces: Piece[] }) {
  const s = useStyles();
  const [items, setItems] = useState<{ id: number; piece: Piece }[]>([]);
  const count = useRef(0);
  const still = useReducedMotion();
  useEffect(() => {
    if (still) {
      setItems(pieces.slice(0, 4).map((piece, id) => ({ id, piece })));
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    let next = 0;
    const print = () => {
      const item = { id: count.current++, piece: pieces[next++ % pieces.length] };
      setItems(old => [item, ...old].slice(0, ROOM));
      timer = setTimeout(print, pauseAfter(count.current) * 1000);
    };
    print();
    return () => clearTimeout(timer);
  }, [pieces, still]);
  return (
    <View style={s.window} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {items.map(({ id, piece }) => <Printed key={id} piece={piece} still={still} />)}
    </View>
  );
}

/** The newest piece is at the top, next to the printer, and pushes the others down as it grows. */
function Printed({ piece, still }: { piece: Piece; still: boolean }) {
  const s = useStyles();
  const { from, title, text, lines = 0, picture, part = [0, 0] } = piece;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const out = useSharedValue(0);
  const measure = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (height === size.height && width === size.width) return;
    setSize({ width, height });
    if (still || out.value > 0) out.value = height;
    else {
      const steps = Math.max(2, Math.round(height / STEP));
      out.value = withTiming(height, { duration: Math.min(620, 160 + height * 5), easing: Easing.steps(steps) });
    }
  };
  const grow = useAnimatedStyle(() => ({ height: out.value }));
  return (
    <Animated.View style={[s.slot, grow]}>
      <View style={s.piece} onLayout={measure}>
        {!!picture && (
          <View style={s.photo}>
            <Image
              source={{ uri: picture }} resizeMode="cover"
              style={{ width: size.width * 1.8, height: 216, left: -part[0] * size.width * 0.8, top: -part[1] * 96 }}
            />
          </View>
        )}
        {!!title && !!from && <Text style={s.from}>{from}</Text>}
        {!!title && <Text style={s.title}>{title}</Text>}
        {!!text && <Text style={s.text}>{text}</Text>}
        {Array.from({ length: lines }, (_, i) => <View key={i} style={s.line} />)}
      </View>
    </Animated.View>
  );
}

const useStyles = makeStyles(({ C, F, type }) => ({
  window: { height: HEIGHT, overflow: 'hidden', borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: C.ink },
  slot: { overflow: 'hidden' },
  piece: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingVertical: 13, borderBottomWidth: 1, borderStyle: 'dashed', borderColor: C.rule },
  photo: { height: 120, overflow: 'hidden' },
  from: { ...type.soft, fontSize: 13, marginBottom: 3 },
  title: { fontFamily: F.bold, fontSize: 18, lineHeight: 24, letterSpacing: -0.4, color: C.ink },
  text: type.body,
  line: { height: 12, marginBottom: 5, borderBottomWidth: 1.5, borderStyle: 'dashed', borderColor: C.edge },
}));
