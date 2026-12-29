// The one screen of the app: input, reading, marking and results.
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Facts, Missing } from '@/components/facts';
import { Grow } from '@/components/grow';
import { Kinds } from '@/components/kinds';
import { Link } from '@/components/link';
import { Logo } from '@/components/logo';
import { MarkedText, Phase } from '@/components/marked-text';
import { Pile } from '@/components/pile';
import { SettingsPanel } from '@/components/settings-panel';
import { COLORS, FONTS, PAD, type, useTextSize } from '@/components/theme';
import { Verdict } from '@/components/verdict';
import { analyze, checkClaim, Doc, findSample, Kind, LookUp, Mark, Picture, Sample, SAMPLES } from '@/lib/analyze';
import { ApiError, looksUp } from '@/lib/settings';
import { worthChecking } from '@/lib/ui/checks';
import { articlePieces, linkPieces, picturePieces } from '@/lib/ui/cuttings';
import { buildDoc, missingFrom } from '@/lib/ui/marks';

const GO: Record<Kind, string> = { text: 'Check this text', url: 'Check this link', image: 'Check this image' };
const FIRST: Record<Kind, string> = { text: 'Reading', url: 'Opening the link', image: 'Looking at the image' };
const NEEDS_SETTINGS = ['not_configured', 'invalid_key', 'no_credit', 'model_not_found'];
const AT_ONCE = 2; // look-ups running at the same time

/** A check that is running or done. */
interface Check { doc: Doc; phase: Phase; sample?: Sample; sourceUrl?: string }

export default function Screen() {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const textSize = useTextSize();
  const [kind, setKind] = useState<Kind>('text');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [picture, setPicture] = useState<Picture | null>(null);
  const [warning, setWarning] = useState<{ text: string; settings?: boolean } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [pieces, setPieces] = useState<object[] | null>(null); // cuttings to show while waiting
  const [status, setStatus] = useState('');
  const [found, setFound] = useState<Mark[]>([]); // claims listed so far
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [ticked, setTicked] = useState(new Set<string>());
  const [lookUps, setLookUps] = useState<Record<string, LookUp>>({}); // by the claim's key
  const request = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  const scrolled = useRef(0);

  const toTop = () => scroll.current?.scrollTo({ y: 0 });

  /** Return to the input with everything still filled in. Also stops a running check. */
  const back = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setCheck(null);
    setPieces(null);
    setOpenKey(null);
    toTop();
  }, []);

  function toggleSettings(open: boolean) {
    setSettingsOpen(open);
    setWarning(null);
    if (open) toTop();
  }

  useEffect(() => {
    const goBack = () => {
      if (settingsOpen) setSettingsOpen(false);
      else if (openKey) setOpenKey(null);
      else if (check || pieces) back();
      else return false;
      return true;
    };
    const listener = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => listener.remove();
  }, [back, check, openKey, pieces, settingsOpen]);

  // Say what is going on, and be honest when it takes long.
  const isWaiting = pieces !== null;
  useEffect(() => {
    if (!isWaiting) return;
    const timers = [
      setTimeout(() => setStatus('Checking the claims. This can take a minute'), 12_000),
      setTimeout(() => setStatus('Still working. Some models take a few minutes'), 45_000),
    ];
    return () => timers.forEach(clearTimeout);
  }, [isWaiting]);

  function changeKind(next: Kind) {
    setKind(next);
    setWarning(null);
  }

  async function pickImage() {
    setWarning(null);
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.85 });
    const image = picked.assets?.[0];
    if (!image) return;
    if (image.base64) setPicture({ uri: image.uri, base64: image.base64, name: image.fileName ?? 'image.jpg' });
    else setWarning({ text: "This image can't be opened. Try another one." });
  }

  /** What to check, or null after telling the reader what is wrong with it. */
  function readInput(): string | Picture | null {
    if (kind === 'text') {
      if (!text.trim()) setWarning({ text: 'Paste some text first.' });
      return text.trim() || null;
    }
    if (kind === 'url') {
      const full = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
      if (/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(full)) return full;
      setWarning({ text: 'Enter a full link, such as https://example.com/article' });
      return null;
    }
    if (!picture) setWarning({ text: 'Choose an image first.' });
    return picture;
  }

  async function start() {
    if (check || pieces) return back();
    const value = readInput();
    if (!value) return;
    const source = kind === 'text' ? (value as string) : '';
    const sample = kind === 'text' ? findSample(source) : undefined;
    setWarning(null);
    setSettingsOpen(false);
    setTicked(new Set());
    setFound([]);
    setLookUps({});
    toTop();
    let result = sample?.result;
    if (!result) {
      setStatus(FIRST[kind]);
      const link = kind === 'url' ? (value as string) : '';
      setPieces(source ? articlePieces(source) : link ? linkPieces(link) : picturePieces((value as Picture).uri));
      const running = new AbortController();
      request.current = running;
      try {
        result = await analyze(kind, value, running.signal, (found, title) => {
          if (running.signal.aborted) return;
          setStatus('Reading');
          setPieces(articlePieces(found, title, link));
        });
      } catch (e) {
        if (running.signal.aborted) return;
        back();
        const code = e instanceof ApiError ? e.code : undefined;
        setWarning({
          text: e instanceof Error ? e.message : 'The check failed. Try again.',
          settings: code !== undefined && NEEDS_SETTINGS.includes(code),
        });
        return;
      }
      if (running.signal.aborted) return;
    }
    setStatus('Marking');
    setPieces(null);
    const doc = buildDoc(source || (result.source_text ?? ''), result) as unknown as Doc;
    setCheck({ doc, phase: 'marking', sample, sourceUrl: kind === 'url' ? (value as string) : undefined });
  }

  function finish() {
    setCheck(now => now && { ...now, phase: 'done' });
    setFound(check?.doc.claims ?? []);
    if (check) lookUpClaims(check);
  }

  /** Look up the claims that matter most, a few at a time. Samples have theirs written in advance. */
  async function lookUpClaims({ doc, sample, sourceUrl }: Check) {
    const running = new AbortController();
    request.current = running;
    const waiting: Mark[] = sample ? doc.claims.filter(claim => sample.checks[claim.claim_id])
      : (await looksUp()) ? worthChecking(doc.claims) as Mark[] : [];
    if (running.signal.aborted) return;
    setLookUps(Object.fromEntries(waiting.map(claim => [claim.key, { state: 'busy' }])));
    const next = async () => {
      for (let claim = waiting.shift(); claim; claim = waiting.shift()) await lookUpClaim(claim, running, sample, sourceUrl);
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
  }

  async function lookUpClaim(claim: Mark, running: AbortController, sample?: Sample, sourceUrl?: string) {
    const show = (lookUp: LookUp) => {
      if (!running.signal.aborted) setLookUps(old => ({ ...old, [claim.key]: lookUp }));
    };
    show({ state: 'busy' });
    try {
      const saved = sample?.checks[claim.claim_id];
      if (saved) await new Promise(done => setTimeout(done, 1100 + 250 * claim.number));
      show({ state: 'done', result: saved ?? await checkClaim(claim, sourceUrl, running.signal) });
    } catch (e) {
      show({ state: 'failed', message: e instanceof Error ? e.message : 'Something went wrong.' });
    }
  }

  /** Scroll as far as needed to show an opened passage and what lies under it. */
  const showPassage = useCallback((passage: View) => passage.measureInWindow((_, y) => {
    const top = insets.top + 60;
    if (y < top || y > windowHeight * 0.45) scroll.current?.scrollTo({ y: scrolled.current + y - top });
  }), [insets.top, windowHeight]);

  const toggle = useCallback((key: string | null) => setOpenKey(open => (open === key ? null : key)), []);
  const tick = (id: string) => setTicked(old => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const isChecked = ({ key, recommended_verification_steps: steps }: Mark) =>
    steps.length > 0 && steps.every((_, i) => ticked.has(`${key}-${i}`));

  const doc = check?.doc;
  const isDone = check?.phase === 'done';
  const isRunning = Boolean(check || pieces);
  const missing: string[] = isDone ? missingFrom(doc!, kind) as string[] : [];

  return (
    <KeyboardAvoidingView style={[s.table, { paddingTop: insets.top }]} behavior="padding">
      <View style={s.header}>
        <Logo />
        <View style={s.tools}>
          {isDone && <Link text="New check" onPress={back} />}
          <Link text="Settings" expanded={settingsOpen} onPress={() => toggleSettings(!settingsOpen)} />
        </View>
      </View>

      <ScrollView
        ref={scroll} style={s.fill} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={false} scrollEventThrottle={32}
        onScroll={e => { scrolled.current = e.nativeEvent.contentOffset.y; }}
      >
        {isRunning ? (
          <Verdict
            status={found.length ? `Marking. ${found.length} ${found.length === 1 ? 'claim' : 'claims'} so far` : status}
            result={isDone ? doc!.result : null} isSample={Boolean(check?.sample)} claims={found} lookUps={lookUps}
            openKey={openKey} isChecked={isChecked} onToggle={toggle}
          />
        ) : <Kinds kind={kind} onChange={changeKind} />}

        <Grow open={settingsOpen}><SettingsPanel onClose={() => toggleSettings(false)} /></Grow>

        <View style={[s.strip, !isRunning && s.input]}>
          {isRunning && kind !== 'text' && (
            <View style={s.source}>
              {kind === 'image' && picture && <Image source={{ uri: picture.uri }} style={s.thumb} resizeMode="contain" />}
              <Text style={[type.soft, s.fill]}>{kind === 'url' ? url.trim() : 'Text found in this image'}</Text>
            </View>
          )}
          {pieces ? <Pile pieces={pieces} /> : check && doc ? (
            <>
              <Grow open={missing.length > 0}><Missing items={missing} /></Grow>
              <MarkedText
                doc={doc} phase={check.phase} openKey={openKey} ticked={ticked} lookUps={lookUps}
                onLookUp={claim => request.current && lookUpClaim(claim, request.current, check.sample, check.sourceUrl)}
                onToggle={toggle} onTick={tick} onOpened={showPassage}
                onMark={claim => setFound(old => [...old, claim])} onMarked={finish}
              />
              {isDone && <Facts doc={doc} />}
              {isDone && <View style={s.end}><Link text="Check something else" onPress={back} /></View>}
            </>
          ) : (
            <>
              {kind === 'text' && (
                <TextInput
                  style={[s.text, textSize, { minHeight: textSize.lineHeight * 5 }]} value={text} onChangeText={value => { setText(value); setWarning(null); }}
                  placeholder="Paste the text you want to check" placeholderTextColor={COLORS.unread} selectionColor={COLORS.amber}
                  accessibilityLabel="Text to check" multiline scrollEnabled={false} allowFontScaling={false} textAlignVertical="top"
                />
              )}
              {kind === 'url' && (
                <>
                  <TextInput
                    style={[s.text, s.linkField, { fontSize: textSize.fontSize }]} value={url}
                    onChangeText={value => { setUrl(value); setWarning(null); }} onSubmitEditing={start}
                    placeholder="Paste a link" placeholderTextColor={COLORS.unread} selectionColor={COLORS.amber}
                    accessibilityLabel="Link to check" autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="go"
                    allowFontScaling={false}
                  />
                  <Text style={type.soft}>Articles, posts and videos.</Text>
                </>
              )}
              {kind === 'image' && (picture ? (
                <View style={s.picked}>
                  <Image source={{ uri: picture.uri }} style={s.picture} resizeMode="contain" accessibilityLabel="Image to check" />
                  <Link text="Remove image" onPress={() => setPicture(null)} />
                </View>
              ) : (
                <Pressable style={s.pick} onPress={pickImage} accessibilityRole="button">
                  <Text style={[s.text, { fontSize: textSize.fontSize }]}>Choose an image</Text>
                  <Text style={type.soft}>From your photo library</Text>
                </Pressable>
              ))}
            </>
          )}
        </View>

        {!isRunning && !settingsOpen && (
          <View style={s.samples}>
            <Text style={type.soft}>Or try a sample</Text>
            {SAMPLES.map(sample => (
              <Pressable key={sample.label} style={s.sample} accessibilityRole="button"
                onPress={() => { changeKind('text'); setText(sample.text); toTop(); }}>
                <Text style={[type.title, s.sampleTitle]}>{sample.label}</Text>
                <Text style={type.soft}>{sample.about}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      {!isDone && !settingsOpen && (
        <View style={[s.actions, { paddingBottom: Math.max(insets.bottom, 14) }]}>
          <Pressable style={({ pressed }) => [s.go, pressed && s.pressed]} onPress={start} accessibilityRole="button">
            <Text style={s.goText}>{isRunning ? 'Stop' : GO[kind]}</Text>
          </Pressable>
          {warning && !isRunning && (
            <View style={s.fill}>
              <Text style={[type.body, s.warning]} accessibilityLiveRegion="assertive">{warning.text}</Text>
              {warning.settings && <Link text="Open settings" onPress={() => toggleSettings(true)} />}
            </View>
          )}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  table: { flex: 1, backgroundColor: COLORS.table },
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: PAD, paddingTop: 12, paddingBottom: 14,
  },
  tools: { flexDirection: 'row', gap: 22 },

  strip: { flexGrow: 1, backgroundColor: COLORS.paper, paddingHorizontal: PAD, paddingTop: 20, paddingBottom: 36 },
  input: { flexGrow: 0, paddingBottom: 24 },
  text: { fontFamily: FONTS.text, color: COLORS.ink, padding: 0, minHeight: 34, ...Platform.select({ web: { outlineWidth: 0 } }) },
  linkField: { height: 48, borderBottomWidth: 1, borderColor: COLORS.edge, marginBottom: 14 },
  pick: { borderWidth: 1, borderStyle: 'dashed', borderColor: COLORS.edge, paddingVertical: 26, paddingHorizontal: 18 },
  picked: { gap: 14, alignItems: 'flex-start' },
  picture: { width: '100%', height: 300 },
  source: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 18 },
  thumb: { width: 84, height: 84 },
  end: { flexDirection: 'row', marginTop: 28 },

  samples: { paddingHorizontal: PAD, paddingTop: 18, paddingBottom: 28, gap: 6 },
  sample: { paddingVertical: 5 },
  sampleTitle: { fontSize: 17 },

  actions: {
    flexDirection: 'row', alignItems: 'center', gap: 16, backgroundColor: COLORS.paper,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: COLORS.rule, paddingHorizontal: PAD, paddingTop: 14,
  },
  go: { backgroundColor: COLORS.amber, paddingHorizontal: 24, paddingVertical: 14 },
  pressed: { backgroundColor: '#f4b342' },
  goText: { fontFamily: FONTS.uiBold, fontSize: 17, color: '#14100a' },
  warning: { color: COLORS.amber },
});
