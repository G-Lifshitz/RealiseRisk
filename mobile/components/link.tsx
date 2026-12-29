import { Pressable, Text } from 'react-native';

import { makeStyles } from './theme';

interface Props {
  text: string;
  onPress: () => void;
  expanded?: boolean;
  /** On the colored bar at the top. */
  onBar?: boolean;
}

export function Link({ text, onPress, expanded, onBar }: Props) {
  const s = useStyles();
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityState={{ expanded }}>
      {({ pressed }) => <Text style={[s.link, (pressed || expanded) && s.lit, onBar && s.bar, onBar && !(pressed || expanded) && s.plain]}>{text}</Text>}
    </Pressable>
  );
}

const useStyles = makeStyles(({ C, type }) => ({
  link: { ...type.soft, textDecorationLine: 'underline', textDecorationColor: C.edge },
  lit: { color: C.ink },
  bar: { color: '#fff', textDecorationColor: '#fff' },
  plain: { textDecorationLine: 'none' },
}));
