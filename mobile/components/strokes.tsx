import { useEffect } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

const ROOM = 10; // strokes reach a little outside their box

interface Props {
  paths: string[];
  width: number;
  height: number;
  color: string;
  thickness?: number;
  style?: StyleProp<ViewStyle>;
}

/** Hand-drawn paths from lib/ui/pen.js, drawn over a box of the given size. */
export function Strokes({ paths, width, height, color, thickness = 2.2, style }: Props) {
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', left: -ROOM, top: -ROOM }, style]}>
      <Svg width={width + 2 * ROOM} height={height + 2 * ROOM} viewBox={`${-ROOM} ${-ROOM} ${width + 2 * ROOM} ${height + 2 * ROOM}`}>
        {paths.map((d, i) => (
          <Path key={i} d={d} fill="none" stroke={color} strokeWidth={thickness} strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </Svg>
    </View>
  );
}

/** Shows its content from left to right, the way a pen would write it. */
export function Drawn({ on = true, delay = 0, duration = 420, width, height, children }: {
  on?: boolean; delay?: number; duration?: number; width: number; height: number; children: React.ReactNode;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withDelay(delay, withTiming(on ? 1 : 0, { duration, easing: Easing.bezier(0.4, 0, 0.2, 1) }));
  }, [on, delay, duration, progress]);
  const clip = useAnimatedStyle(() => ({ width: progress.value * (width + 2 * ROOM) }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: -ROOM, top: -ROOM, height: height + 2 * ROOM, overflow: 'hidden' }, clip]}
    >
      <View style={{ position: 'absolute', left: ROOM, top: ROOM, width, height }}>{children}</View>
    </Animated.View>
  );
}
