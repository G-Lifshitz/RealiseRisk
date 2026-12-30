import { Pressable, Text, View } from 'react-native';

import type { Notice } from '@/lib/notice';

import { Link } from './link';
import { Paper } from './paper';
import { makeStyles, useLook } from './theme';

interface Props { notice: Notice; onYes: () => void; onCancel: () => void; onChange: () => void }

/** Says where things go, before the first check sends anything. Its button is not where "Check" was, so a second tap can't agree unread. */
export function BeforeSending({ notice, onYes, onCancel, onChange }: Props) {
  const s = useStyles();
  const { type } = useLook();
  return (
    <Paper>
      <View style={s.notice}>
        <Text style={s.title} accessibilityRole="header">{notice.title}</Text>
        {notice.lines.map(line => <Text key={line} style={type.body}>{line}</Text>)}
        <Text style={type.soft}>We ask once, and again if you change the AI provider.</Text>
        <Pressable style={({ pressed }) => [s.yes, pressed && s.pressed]} onPress={onYes} accessibilityRole="button">
          <Text style={s.yesText}>{notice.yes}</Text>
        </Pressable>
        <View style={s.other}>
          <Link text="Cancel" onPress={onCancel} />
          <Link text="Change the provider" onPress={onChange} />
        </View>
      </View>
    </Paper>
  );
}

const useStyles = makeStyles(({ C, F, isTabloid, type }) => ({
  notice: { gap: 12 },
  title: isTabloid ? { ...type.head, fontSize: 48, lineHeight: 50 } : { ...type.head, fontSize: 21, lineHeight: 28 },
  yes: { backgroundColor: C.button, alignItems: 'center', paddingVertical: isTabloid ? 11 : 15, marginTop: 8 },
  pressed: { backgroundColor: isTabloid ? '#333' : C.pressed },
  yesText: isTabloid
    ? { fontFamily: F.head, fontSize: 33, lineHeight: 37, color: '#fff', textTransform: 'uppercase' }
    : { fontFamily: F.bold, fontSize: 16.5, lineHeight: 23, color: '#fff' },
  other: { flexDirection: 'row', gap: 22 },
}));
