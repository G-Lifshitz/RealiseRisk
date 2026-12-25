import { Pressable, StyleSheet, Text } from 'react-native';

import { COLORS, type } from './theme';

interface Props {
  text: string;
  onPress: () => void;
  expanded?: boolean;
}

export function Link({ text, onPress, expanded }: Props) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityState={{ expanded }}>
      {({ pressed }) => <Text style={[type.soft, s.link, (pressed || expanded) && s.lit]}>{text}</Text>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  link: { textDecorationLine: 'underline', textDecorationColor: COLORS.edge },
  lit: { color: COLORS.ink },
});
