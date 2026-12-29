import { ReactNode, useState } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useLook } from './theme';

const TOOTH = 14;
const DEPTH = 7;

/** A sheet to put things on. In the receipts look it is torn off along the bottom. */
export function Paper({ children, style, torn = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; torn?: boolean }) {
  const { C, edge, isTabloid, pad } = useLook();
  const [width, setWidth] = useState(0);
  const teeth = Array.from({ length: Math.ceil(width / TOOTH) }, () => `l${TOOTH / 2} ${DEPTH}l${TOOTH / 2} ${-DEPTH}`).join('');
  return (
    <View style={{ marginHorizontal: edge }}>
      <View style={[{ backgroundColor: C.paper, paddingHorizontal: pad, paddingTop: 18, paddingBottom: 24 }, style]}
        onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {children}
      </View>
      {!isTabloid && torn && (
        <Svg width={width} height={DEPTH} style={{ marginTop: -0.5 }}><Path d={`M0 0${teeth}Z`} fill={C.paper} /></Svg>
      )}
    </View>
  );
}
