// The drop cap logo: one big R starts both words.
import Svg, { Path, Rect } from 'react-native-svg';

import { useLook } from '@/components/theme';
import { LOGO } from '@/lib/ui/logo';

const HEIGHT = 36;

export function Logo() {
  const { C } = useLook();
  return (
    <Svg
      width={(HEIGHT * LOGO.width) / LOGO.height} height={HEIGHT} viewBox={`0 0 ${LOGO.width} ${LOGO.height}`}
      accessible accessibilityRole="image" accessibilityLabel="RealiseRisk">
      <Path d={LOGO.letters} fill={C.logo} />
      <Rect {...LOGO.box} fill={C.logoBox} />
      <Path d={LOGO.boxed} fill={C.logoBoxed} />
    </Svg>
  );
}
