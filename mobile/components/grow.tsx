import { useEffect, useState } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

/** Opens a gap for its content and closes it again. */
export function Grow({ open, children, style }: { open: boolean; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const [wasOpen, setWasOpen] = useState(open);
  if (open && !wasOpen) setWasOpen(true); // content is built the first time it is needed
  const height = useSharedValue(0);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(open ? 1 : 0, { duration: 460, easing: Easing.bezier(0.22, 0.8, 0.24, 1) });
  }, [open, progress]);
  const gap = useAnimatedStyle(() => ({ height: progress.value * height.value }));
  return (
    <Animated.View
      style={[{ overflow: 'hidden' }, style, gap]}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      {wasOpen && (
        <View
          style={{ position: 'absolute', left: 0, right: 0, top: 0 }}
          onLayout={e => { height.value = e.nativeEvent.layout.height; }}
        >
          {children}
        </View>
      )}
    </Animated.View>
  );
}
