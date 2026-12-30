// The one screen of the app: input, reading, marking and results.
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BeforeSending } from '@/components/before-sending';
import { Facts, Missing } from '@/components/facts';
import { Grow } from '@/components/grow';
import { Kinds } from '@/components/kinds';
import { Link } from '@/components/link';
import { Logo } from '@/components/logo';
import { MarkedText, Phase } from '@/components/marked-text';
import { Paper } from '@/components/paper';
import { Pile } from '@/components/pile';
import { Printer } from '@/components/printer';
import { SettingsPanel } from '@/components/settings-panel';
import { makeStyles, useLook, useTextSize } from '@/components/theme';
import { Verdict } from '@/components/verdict';
import { analyze, checkClaim, Doc, findSample, Kind, LookUp, Mark, Picture, Sample, SAMPLES } from '@/lib/analyze';
import { agree, noticeToShow, type Notice } from '@/lib/notice';
import { ApiError, looksUp, type Usage } from '@/lib/settings';
import { worthChecking } from '@/lib/ui/checks';
import { costLine } from '@/lib/ui/cost';
import { articlePieces, linkPieces, picturePieces } from '@/lib/ui/cuttings';
import { buildDoc, missingFrom } from '@/lib/ui/marks';

const GO: Record<Kind, string> = { text: 'Check this text', url: 'Check this link', image: 'Check this image' };
const FIRST: Record<Kind, string> = { text: 'Reading', url: 'Opening the link', image: 'Looking at the image' };
const NEEDS_SETTINGS = ['not_configured', 'invalid_key', 'no_credit', 'model_not_found'];
const AT_ONCE = 2; // look-ups running at the same time

/** A check that is running or done. */
interface Check { doc: Doc; phase: Phase; sample?: Sample; sourceUrl?: string }

export default function Screen() {
  const s = useStyles();
  const { C, isTabloid, type } = useLook();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const textSize = useTextSize();
  const [kind, setKind] = useState<Kind>('text');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [picture, setPicture] = useState<Picture | null>(null);
  const [warning, setWarning] = useState<{ text: string; settings?: boolean } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [pieces, setPieces] = useState<object[] | null>(null); // cuttings to show while waiting
  const [status, setStatus] = useState('');
  const [found, setFound] = useState<Mark[]>([]); // claims listed so far
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [ticked, setTicked] = useState(new Set<string>());
  const [lookUps, setLookUps] = useState<Record<string, LookUp>>({}); // by the claim's key
  const [used, setUsed] = useState<(Usage | undefined)[]>([]); // by the analysis and every look-up that has ended
  const request = useRef<AbortController | null>(null);
  const isAsking = useRef(false);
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
    setNotice(null);
    setWarning(null);
    if (open) toTop();
  }

  useEffect(() => {
    const goBack = () => {
      if (settingsOpen) setSettingsOpen(false);
      else if (notice) setNotice(null);
      else if (openKey) setOpenKey(null);
      else if (check || pieces) back();
      else return false;
      return true;
    };
    const listener = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => listener.remove();
  }, [back, check, notice, openKey, pieces, settingsOpen]);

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

  /** Whether the reader agreed to where this goes. If not, this shows them the notice, and nothing is sent. */
  async function mayGo(): Promise<boolean> {
    if (isAsking.current) return false;
    isAsking.current = true;
    try {
      const next = await noticeToShow();
      setNotice(next);
      if (next) toTop();
      return !next;
    } catch (e) {
      setWarning({ text: e instanceof Error ? e.message : 'The check failed. Try again.' });
      return false;
    } finally {
      isAsking.current = false;
    }
  }

  async function start() {
    if (check || pieces) return back();
    const value = readInput();
    if (!value) return;
    const source = kind === 'text' ? (value as string) : '';
    const sample = kind === 'text' ? findSample(source) : undefined;
    setWarning(null);
    if (!sample && !(await mayGo())) return;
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
    setUsed([result.usage]);
    const doc = buildDoc(result.source_text ?? source, result) as unknown as Doc;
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
      if (!saved && await noticeToShow()) throw new Error('You changed the AI provider. Start a new check to use it.');
      const result = saved ?? await checkClaim(claim, sourceUrl, running.signal);
      show({ state: 'done', result });
      if (!running.signal.aborted) setUsed(old => [...old, result.usage]);
    } catch (e) {
      const usage = e instanceof ApiError ? e.usage : undefined; // it can fail after a part was paid for
      if (usage && !running.signal.aborted) setUsed(old => [...old, usage]);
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
  const isLookingUp = Object.values(lookUps).some(({ state }) => state === 'busy');
  const cost = isDone && !check.sample ? costLine(used, isLookingUp) : null;
  const missing: string[] = isDone ? missingFrom(doc!, kind) as string[] : [];

  const isRed = isWaiting && isTabloid; // the tabloid's wait is a red page

  return (
    <KeyboardAvoidingView style={[s.table, isRed && s.red]} behavior="padding">
      <View style={[s.header, { paddingTop: insets.top + 12 }]}>
        <Logo />
        <View style={s.tools}>
          {isDone && <Link onBar text="New check" onPress={back} />}
          <Link onBar text="Settings" expanded={settingsOpen} onPress={() => toggleSettings(!settingsOpen)} />
        </View>
      </View>

      <ScrollView
        ref={scroll} style={s.fill} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={false} scrollEventThrottle={32}
        onScroll={e => { scrolled.current = e.nativeEvent.contentOffset.y; }}
      >
        <Grow open={settingsOpen}><SettingsPanel onClose={() => toggleSettings(false)} /></Grow>
        {isRunning && (
          <Verdict
            status={found.length ? `Marking. ${found.length} ${found.length === 1 ? 'claim' : 'claims'} so far` : status}
            isWaiting={isWaiting} result={isDone ? doc!.result : null} isSample={Boolean(check?.sample)} claims={found} lookUps={lookUps} cost={cost}
            openKey={openKey} isChecked={isChecked} onToggle={toggle}
          />
        )}

        {notice && (
          <BeforeSending notice={notice} onCancel={() => setNotice(null)} onChange={() => toggleSettings(true)}
            onYes={() => agree(notice).then(start)} />
        )}

        <View style={notice ? s.hidden : isRunning && !isWaiting && s.second}>
          <Paper style={[isWaiting && s.waiting, isRed && s.red]}>
            {isRunning && kind !== 'text' && (
              <View style={s.source}>
                {kind === 'image' && picture && <Image source={{ uri: picture.uri }} style={s.thumb} resizeMode="contain" />}
                <Text style={[type.soft, s.fill, isRed && s.onRed]} numberOfLines={isWaiting ? 1 : undefined}>
                  {kind === 'url' ? url.trim() : 'Text found in this image'}
                </Text>
              </View>
            )}
            {pieces ? (isTabloid ? <Pile pieces={pieces} /> : <Printer pieces={pieces} />) : check && doc ? (
              <>
                <Grow open={missing.length > 0}><Missing items={missing} /></Grow>
                <MarkedText
                  key={isTabloid ? 'tabloid' : 'receipts'} // the lines break elsewhere in another font
                  doc={doc} phase={check.phase} openKey={openKey} ticked={ticked} lookUps={lookUps}
                  onLookUp={claim => request.current && lookUpClaim(claim, request.current, check.sample, check.sourceUrl)}
                  onToggle={toggle} onTick={tick} onOpened={showPassage}
                  onMark={claim => setFound(old => (old.some(({ key }) => key === claim.key) ? old : [...old, claim]))} onMarked={finish}
                />
                {isDone && <Facts doc={doc} lookUps={lookUps} />}
                {isDone && <View style={s.end}><Link text="Check something else" onPress={back} /></View>}
              </>
            ) : (
              <>
                {kind === 'text' && (
                  <View>
                    {!text && <Text style={[s.ask, s.under]} aria-hidden>Paste the text you want to check</Text>}
                    <TextInput
                      style={[s.text, textSize, { minHeight: textSize.lineHeight * 5 }]} value={text}
                      onChangeText={value => { setText(value); setWarning(null); }} selectionColor={C.accent}
                      accessibilityLabel="Text to check" multiline scrollEnabled={false} allowFontScaling={false} textAlignVertical="top"
                    />
                  </View>
                )}
                {kind === 'url' && (
                  <>
                    <View style={s.linkField}>
                      {!url && <Text style={[s.ask, s.under]} aria-hidden>Paste a link</Text>}
                      <TextInput
                        style={[s.text, s.fill, { fontSize: textSize.fontSize }]} value={url}
                        onChangeText={value => { setUrl(value); setWarning(null); }} onSubmitEditing={start} selectionColor={C.accent}
                        accessibilityLabel="Link to check" autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="go"
                        allowFontScaling={false}
                      />
                    </View>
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
                    <Text style={s.ask}>Choose an image</Text>
                    <Text style={type.soft}>From your photo library</Text>
                  </Pressable>
                ))}
              </>
            )}
          </Paper>
        </View>

        {!isRunning && !settingsOpen && !notice && (
          <>
            <Kinds kind={kind} onChange={changeKind} />
            <View style={s.samples}>
              <Text style={s.samplesTitle}>Or try a sample</Text>
              {SAMPLES.map((sample, i) => (
                <Pressable key={sample.label} style={[s.sample, i > 0 && s.nextSample]} accessibilityRole="button"
                  onPress={() => { changeKind('text'); setText(sample.text); toTop(); }}>
                  <Text style={isTabloid ? type.head : type.bold}>{sample.label}</Text>
                  <Text style={[type.soft, s.about]}>{sample.about}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      {!isDone && !settingsOpen && !notice && (
        <View style={[s.actions, isRed && s.red, { paddingBottom: Math.max(insets.bottom, 14) }]}>
          {warning && !isRunning && (
            <View>
              <Text style={s.warning} accessibilityLiveRegion="assertive">{warning.text}</Text>
              {warning.settings && <Link text="Open settings" onPress={() => toggleSettings(true)} />}
            </View>
          )}
          <Pressable style={({ pressed }) => [s.go, pressed && s.pressed]} onPress={start} accessibilityRole="button">
            <Text style={s.goText}>{isRunning ? 'Stop' : GO[kind]}</Text>
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles(({ C, F, isTabloid, pad, type }) => ({
  table: { flex: 1, backgroundColor: C.table },
  red: { backgroundColor: C.accent, borderColor: C.accent },
  onRed: { color: '#fff' },
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: C.bar,
    paddingHorizontal: pad, paddingBottom: 12, ...(!isTabloid && { borderBottomWidth: 5, borderColor: '#a87c0a' }),
  },
  tools: { flexDirection: 'row', gap: 22 },

  second: isTabloid ? { borderTopWidth: 3, borderColor: C.ink } : { marginTop: 22, marginBottom: 30 },
  hidden: { display: 'none' },
  waiting: { paddingTop: 0 },
  text: { fontFamily: F.text, color: C.ink, padding: 0, minHeight: 34, ...Platform.select({ web: { outlineWidth: 0 } }) },
  ask: isTabloid ? { ...type.head, fontSize: 44, lineHeight: 47 } : { ...type.body, fontSize: 15.5, lineHeight: 31, color: C.unread },
  under: { position: 'absolute', left: 0, right: 0, top: 0 },
  linkField: { height: isTabloid ? 62 : 48, borderBottomWidth: 2, borderColor: C.edge, marginBottom: 14 },
  pick: { borderWidth: 2, borderStyle: 'dashed', borderColor: C.edge, paddingVertical: 26, paddingHorizontal: 18 },
  picked: { gap: 14, alignItems: 'flex-start' },
  picture: { width: '100%', height: 300 },
  source: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 14 },
  thumb: { width: 84, height: 60 },
  end: { flexDirection: 'row', marginTop: 28 },

  samples: { paddingHorizontal: pad, paddingTop: 16, paddingBottom: 28 },
  samplesTitle: {
    ...type.body, fontFamily: F.medium, borderColor: C.ink, marginBottom: 4,
    ...(isTabloid ? { borderTopWidth: 3, paddingTop: 12 } : { borderBottomWidth: 1.5, borderStyle: 'dashed', paddingBottom: 10 }),
  },
  sample: { paddingVertical: isTabloid ? 11 : 8 },
  nextSample: isTabloid ? { borderTopWidth: 1, borderColor: C.rule } : {},
  about: { color: isTabloid ? C.soft : '#3b2f0c' },

  actions: { gap: 10, backgroundColor: C.table, paddingHorizontal: pad, paddingTop: 12 },
  go: { backgroundColor: C.button, alignItems: 'center', paddingVertical: isTabloid ? 11 : 15 },
  pressed: { backgroundColor: isTabloid ? '#333' : C.pressed },
  goText: isTabloid
    ? { fontFamily: F.head, fontSize: 33, lineHeight: 37, color: '#fff', textTransform: 'uppercase' }
    : { fontFamily: F.bold, fontSize: 16.5, lineHeight: 23, color: '#fff' },
  warning: { ...type.body, fontFamily: F.medium, color: isTabloid ? C.high : C.ink },
}));
