import { StyleSheet, Text, TextStyle } from 'react-native';

export type Range = { start: number; end: number } | null;
export interface LineMeasurerProps {
  text: string;
  style: TextStyle;
  onLines: (lines: Range[]) => void;
}

/** Lays the text out without showing it, and reports where each line starts and ends. Blank lines are null. */
export function LineMeasurer({ text, style, onLines }: LineMeasurerProps) {
  return (
    <Text
      style={[style, s.hidden]}
      allowFontScaling={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onTextLayout={e => {
        let at = 0;
        onLines(e.nativeEvent.lines.map(line => {
          const words = line.text.trim();
          if (!words) return null;
          const start = text.indexOf(words, at);
          if (start < 0) return null;
          at = start + words.length;
          return { start, end: at };
        }));
      }}
    >
      {text}
    </Text>
  );
}

const s = StyleSheet.create({ hidden: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 } });
