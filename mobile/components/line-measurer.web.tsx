import { useLayoutEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { breakLines } from '@/lib/ui/lines';

import type { LineMeasurerProps } from './line-measurer';

/** React Native for Web can't report text lines, so this reads them from the browser. */
export function LineMeasurer({ text, style, onLines }: LineMeasurerProps) {
  const ref = useRef<View>(null);
  const { fontFamily, fontSize, lineHeight } = style;
  useLayoutEffect(() => {
    const box = ref.current as unknown as HTMLElement;
    Object.assign(box.style, { display: 'block', fontFamily, fontSize: `${fontSize}px`, lineHeight: `${lineHeight}px` });
    onLines(breakLines(text, box, lineHeight));
  }, [text, fontFamily, fontSize, lineHeight, onLines]);
  return <View ref={ref} style={s.hidden} />;
}

const s = StyleSheet.create({ hidden: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 } });
