// The wait: cuttings from what is being checked land on a pile, until the answer comes.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing, SlideOutLeft, SlideOutRight, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { pauseAfter, spotFor } from '@/lib/ui/cuttings';
import { hash, rng } from '@/lib/ui/pen';

import { cutPath } from './sources';
import { makeStyles } from './theme';

const ROOM = 5; // cuttings on the pile at the same time
const HEIGHT = 330;

/** Made by lib/ui/cuttings.js. `lines` stands for text that can't be read yet, `part` for the place in a picture. */
export interface Piece { from?: string; title?: string; text?: string; lines?: number; picture?: string; part?: number[] }
interface Item { id: number; piece: Piece }

export function Pile({ pieces }: { pieces: Piece[] }) {
  const s = useStyles();
  const [items, setItems] = useState<Item[]>([]);
  const [width, setWidth] = useState(0);
  const count = useRef(0);
  const still = useReducedMotion();

  useEffect(() => {
    if (still) {
      setItems(pieces.slice(0, ROOM).map((piece, id) => ({ id, piece })));
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    let next = 0;
    const add = () => {
      const item = { id: count.current++, piece: pieces[next++ % pieces.length] };
      setItems(old => [...old.filter(({ piece }) => piece !== item.piece), item].slice(-ROOM));
      timer = setTimeout(add, pauseAfter(count.current) * 1000);
    };
    add();
    return () => clearTimeout(timer);
  }, [pieces, still]);

  return (
    <View
      style={s.pile} onLayout={e => setWidth(e.nativeEvent.layout.width)}
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    >
      {width > 0 && items.map(({ id, piece }, i) => (
        <Cutting key={id} id={id} piece={piece} age={items.length - 1 - i} room={width} still={still} />
      ))}
    </View>
  );
}

function Cutting({ id, piece, age, room, still }: { id: number; piece: Piece; age: number; room: number; still: boolean }) {
  const s = useStyles();
  const { from, title, text, lines = 0, picture, part = [0, 0] } = piece;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const landed = useSharedValue(still ? 1 : 0);
  const { spot, edge } = useMemo(() => {
    const random = rng(hash(text ?? title ?? 'cutting') + id);
    return { spot: spotFor(id, random), edge: cutPath(size.width, size.height, random) };
  }, [id, size, text, title]);
  const isMeasured = size.width > 0;
  useEffect(() => {
    if (isMeasured && !still) landed.value = withTiming(1, { duration: 720, easing: Easing.bezier(0.16, 0.8, 0.3, 1) });
  }, [isMeasured, landed, still]);

  const x = spot.x * Math.max(0, room - size.width);
  const y = spot.y * Math.max(0, HEIGHT - size.height);
  const away = spot.side < 0 ? -size.width - 80 : room + 60;
  const fly = useAnimatedStyle(() => {
    const left = 1 - landed.value;
    return {
      opacity: isMeasured ? 1 : 0,
      transform: [
        { translateX: x + (away - x) * left }, { translateY: y + 40 * left },
        { rotate: `${spot.turn + (spot.swing - spot.turn) * left}deg` },
      ],
    };
  });
  const photo = Math.min(230, room * 0.68) - 16;
  return (
    <Animated.View style={s.place} exiting={still ? undefined : (spot.side < 0 ? SlideOutLeft : SlideOutRight).duration(380)}>
      <Animated.View style={[s.cutting, fly]} onLayout={e => setSize(e.nativeEvent.layout)}>
        <Svg style={s.paper} width={size.width + 6} height={size.height + 10}>
          <Path d={edge} fill="#000" fillOpacity={0.28} transform="translate(2 5)" />
          <Path d={edge} fill="#fff" />
        </Svg>
        <View style={picture ? s.around : s.inside}>
          {!!picture && (
            <View style={[s.photo, { width: photo, height: photo / 1.5 }]}>
              <Image
                source={{ uri: picture }} resizeMode="cover"
                style={{ width: photo * 2, height: photo / 0.75, left: -part[0] * photo, top: -part[1] * (photo / 1.5) }}
              />
            </View>
          )}
          {!!from && <Text style={s.from}>{from}</Text>}
          {!!title && <Text style={s.title}>{title}</Text>}
          {!!text && <Text style={s.text}>{text}</Text>}
          {Array.from({ length: lines }, (_, i) => <View key={i} style={[s.line, i === lines - 1 && s.end]} />)}
        </View>
        <Svg style={s.paper} width={size.width} height={size.height}><Path d={edge} fill="#000" fillOpacity={age * 0.07} /></Svg>
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles(({ F }) => ({
  pile: { height: HEIGHT },
  place: { ...StyleSheet.absoluteFillObject },
  cutting: { position: 'absolute', left: 0, top: 0, width: '68%', maxWidth: 230 },
  paper: { position: 'absolute', left: 0, top: 0 },
  inside: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 },
  around: { padding: 8 },
  photo: { overflow: 'hidden' },
  from: { fontFamily: F.text, fontSize: 13, lineHeight: 17, color: '#555', marginBottom: 6 },
  title: { fontFamily: F.head, fontSize: 27, lineHeight: 29, color: '#111', textTransform: 'uppercase' },
  text: { fontFamily: F.text, fontSize: 14, lineHeight: 20, color: '#111' },
  line: { height: 5, marginTop: 11, backgroundColor: '#c4c4c4' },
  end: { width: '58%' },
}));
