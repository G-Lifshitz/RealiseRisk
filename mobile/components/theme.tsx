// The two looks of the app, the same as in web/ui/tabloid.css and web/ui/receipts.css.
import { createContext, ReactNode, useContext, useState } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';

import { saveLook } from '@/lib/settings';
import { LOOKS, LookId } from '@/lib/looks';

const TABLOID = {
  table: '#fff', paper: '#fff', between: '#efefed', lit: '#ffe9ea', ink: '#111', soft: '#555', unread: '#767676', rule: '#d0d0d0', edge: '#777',
  accent: '#d8121f', high: '#c90f1c', medium: '#955c00', low: '#0a7340', pressure: '#955c00', unknown: '#555', ai: '#555',
  bar: '#d8121f', logo: '#fff', logoBox: '#fff', logoBoxed: '#d8121f', button: '#111', pressed: '#d8121f',
};
const RECEIPTS: typeof TABLOID = {
  table: '#f5bf2b', paper: '#fff', between: '#ececea', lit: '#ffeeb8', ink: '#1a1a1a', soft: '#595959', unread: '#757575', rule: '#b5b5b5', edge: '#777',
  accent: '#1a1a1a', high: '#b5121e', medium: '#855200', low: '#0b6238', pressure: '#855200', unknown: '#595959', ai: '#595959',
  bar: '#1a1a1a', logo: '#fff', logoBox: '#f5bf2b', logoBoxed: '#1a1a1a', button: '#1a1a1a', pressed: '#3d3d3d',
};
const FRANKLIN = {
  text: 'LibreFranklin_400Regular', medium: 'LibreFranklin_600SemiBold', bold: 'LibreFranklin_700Bold', head: 'LeagueGothic_400Regular',
};
const MONO: typeof FRANKLIN = {
  text: 'SplineSansMono_400Regular', medium: 'SplineSansMono_500Medium', bold: 'SplineSansMono_700Bold', head: 'SplineSansMono_700Bold',
};

function makeLook(id: LookId, C: typeof TABLOID, F: typeof FRANKLIN) {
  const isTabloid = id === 'tabloid';
  const size = isTabloid ? { fontSize: 16, lineHeight: 23 } : { fontSize: 14.5, lineHeight: 21 };
  return {
    id, C, F, isTabloid,
    pad: 18,
    /** The table shows on both sides of a receipt. A front page fills the screen. */
    edge: isTabloid ? 0 : 18,
    colorOf: (type: string) => C[type as keyof typeof C] ?? C.unknown,
    type: StyleSheet.create({
      body: { fontFamily: F.text, ...size, color: C.ink },
      soft: { fontFamily: F.text, ...size, color: C.soft },
      bold: { fontFamily: F.bold, ...size, color: C.ink },
      title: { fontFamily: F.bold, fontSize: 17, lineHeight: 24, color: C.ink },
      /** Headlines. League Gothic is narrow and only used in capitals. */
      head: isTabloid
        ? { fontFamily: F.head, fontSize: 30, lineHeight: 34, color: C.ink, textTransform: 'uppercase' }
        : { fontFamily: F.head, fontSize: 18, lineHeight: 25, letterSpacing: -0.4, color: C.ink },
    }),
  };
}
export type Look = ReturnType<typeof makeLook>;

const ALL: Record<LookId, Look> = { tabloid: makeLook('tabloid', TABLOID, FRANKLIN), receipts: makeLook('receipts', RECEIPTS, MONO) };
const LookContext = createContext<{ look: Look; choose: (id: LookId) => void }>({ look: ALL[LOOKS[0]], choose: () => {} });

export function LookProvider({ first, children }: { first: LookId; children: ReactNode }) {
  const [id, setId] = useState(first);
  const choose = (next: LookId) => {
    setId(next);
    saveLook(next).catch(() => {}); // it still applies until the app is closed
  };
  return <LookContext.Provider value={{ look: ALL[id], choose }}>{children}</LookContext.Provider>;
}

export const useLook = () => useContext(LookContext).look;
export const useChooseLook = () => useContext(LookContext).choose;

/** A hook that gives a component its styles in the current look. */
export function makeStyles<T extends StyleSheet.NamedStyles<T>>(create: (look: Look) => T & StyleSheet.NamedStyles<any>) {
  const made: Partial<Record<LookId, T>> = {};
  return function useStyles(): T {
    const look = useLook();
    return (made[look.id] ??= StyleSheet.create(create(look)) as T);
  };
}

/** Size and line height of the checked text. Marks are drawn for exact lines, so the system's text size is applied here. */
export function useTextSize() {
  const { isTabloid } = useLook();
  const scale = Math.min(useWindowDimensions().fontScale || 1, 1.8);
  return { fontSize: (isTabloid ? 17 : 15.5) * scale, lineHeight: Math.round((isTabloid ? 33 : 31) * scale) };
}
