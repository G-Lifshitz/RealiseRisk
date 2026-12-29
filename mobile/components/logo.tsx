// The drop cap logo: one big R starts both words.
import Svg, { Path, Rect } from 'react-native-svg';

import { COLORS } from '@/components/theme';
import { LOGO } from '@/lib/ui/logo';

const HEIGHT = 36;

export function Logo() {
  return (
    <Svg
      width={(HEIGHT * LOGO.width) / LOGO.height} height={HEIGHT} viewBox={`0 0 ${LOGO.width} ${LOGO.height}`}
      accessible accessibilityRole="image" accessibilityLabel="RealiseRisk">
      <Path d={LOGO.letters} fill={COLORS.ink} />
      <Rect {...LOGO.box} fill={COLORS.amber} />
      <Path d={LOGO.boxed} fill={COLORS.paper} />
    </Svg>
  );
}
