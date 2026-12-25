import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SettingsPanel } from '@/components/settings-panel';
import { API, headers as aiHeaders } from '@/lib/settings';

// ── Tokens ────────────────────────────────────────────────────────────────────
const C = {
  bg:      '#080808',
  bg2:     '#101010',
  bg3:     '#161616',
  bg4:     '#1e1e1e',
  border:  '#1e1e1e',
  border2: '#2a2a2a',
  text:    '#f2ede5',
  text2:   '#7a7570',
  text3:   '#3d3a37',
  accent:  '#e8a020',
  accentDim: 'rgba(232,160,32,0.12)',
  red:     '#d64040',
  redDim:  'rgba(214,64,64,0.12)',
  green:   '#3aaf6e',
  greenDim:'rgba(58,175,110,0.12)',
};

const TABS = ['url', 'text', 'image'] as const;
type Tab    = typeof TABS[number];
type Screen = 'input' | 'settings' | 'loading' | 'results' | 'error';

interface AnalysisResult {
  summary?: string;
  overall_risk?: { level: string; confidence: number; rationale?: string[] };
  ai_generated?: { verdict: string; confidence: number; signals?: string[] };
  claims?: Array<{
    claim_text: string; potential_harm: string;
    claim_type?: string; topic?: string;
    risk_signals?: string[]; recommended_verification_steps?: string[];
  }>;
  manipulation_signals?: {
    language_cues?: string[]; structure_cues?: string[];
    source_cues?: string[];   engagement_cues?: string[];
  };
  transparency?: {
    byline_present: boolean; date_present: boolean;
    primary_sources_cited: string; evidence_quality_notes?: string[];
  };
  web_sources?: Array<{ claim: string; snippets: string[] }>;
  uncertainty_and_limits?: string[];
}

// ── Animated spinner ──────────────────────────────────────────────────────────
function Spinner() {
  const rot = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.loop(
      Animated.timing(rot, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true })
    ).start();
  }, [rot]);
  const rotate = rot.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <View style={s.spinnerWrap}>
      <Animated.View style={[s.spinnerOuter, { transform: [{ rotate }] }]} />
      <View style={s.spinnerInner} />
      <View style={s.spinnerDot} />
    </View>
  );
}

// ── Pulsing status dot ────────────────────────────────────────────────────────
function StatusDot({ online }: { online: boolean | null }) {
  const op = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.loop(Animated.sequence([
      Animated.timing(op, { toValue: 0.25, duration: 1200, useNativeDriver: true }),
      Animated.timing(op, { toValue: 1,    duration: 1200, useNativeDriver: true }),
    ])).start();
  }, [op]);
  const color = online === null ? C.text3 : online ? C.green : C.red;
  return <Animated.View style={[s.statusDot, { backgroundColor: color, opacity: op }]} />;
}

// ── Sliding tab bar ───────────────────────────────────────────────────────────
function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  const slideX  = useRef(new Animated.Value(0)).current;
  const widths  = useRef<number[]>([0, 0, 0]).current;
  const offsets = useRef<number[]>([0, 0, 0]).current;

  function onLayout(i: number, e: LayoutChangeEvent) {
    widths[i]  = e.nativeEvent.layout.width;
    offsets[i] = e.nativeEvent.layout.x;
  }

  useEffect(() => {
    const idx = TABS.indexOf(active);
    Animated.spring(slideX, {
      toValue: offsets[idx] ?? 0,
      useNativeDriver: true,
      tension: 280, friction: 28,
    }).start();
  }, [active]);

  return (
    <View style={s.tabBar}>
      <Animated.View style={[
        s.tabSlider,
        { width: widths[TABS.indexOf(active)] || '33%', transform: [{ translateX: slideX }] }
      ]} />
      {TABS.map((t, i) => (
        <Pressable
          key={t}
          style={s.tabBtn}
          onLayout={e => onLayout(i, e)}
          onPress={() => onChange(t)}
        >
          <Text style={[s.tabLabel, active === t && s.tabLabelActive]}>
            {t.toUpperCase()}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

// ── Collapsible section ───────────────────────────────────────────────────────
function Section({ title, accent, children }: { title: string; accent?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  const rot = useRef(new Animated.Value(1)).current;

  function toggle() {
    Animated.timing(rot, { toValue: open ? 0 : 1, duration: 180, useNativeDriver: true }).start();
    setOpen(o => !o);
  }

  const chevronRotate = rot.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });

  return (
    <View style={s.section}>
      <Pressable onPress={toggle} style={s.sectionHead}>
        {accent && <View style={[s.sectionAccentBar, { backgroundColor: accent }]} />}
        <Text style={s.sectionTitle}>{title}</Text>
        <Animated.Text style={[s.chevron, { transform: [{ rotate: chevronRotate }] }]}>⌃</Animated.Text>
      </Pressable>
      {open && <View style={s.sectionBody}>{children}</View>}
    </View>
  );
}

// ── Bullet row ────────────────────────────────────────────────────────────────
function Bullet({ text, arrow }: { text: string; arrow?: boolean }) {
  return (
    <View style={s.bulletRow}>
      <Text style={[s.bulletMark, arrow && { color: C.accent }]}>{arrow ? '→' : '·'}</Text>
      <Text style={s.bulletText}>{text}</Text>
    </View>
  );
}

// ── Pill badge ────────────────────────────────────────────────────────────────
function Badge({ label, color, dim }: { label: string; color: string; dim: string }) {
  return (
    <View style={[s.badge, { borderColor: color, backgroundColor: dim }]}>
      <Text style={[s.badgeText, { color }]}>{label}</Text>
    </View>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function RiskLensApp() {
  const [screen,      setScreen]      = useState<Screen>('input');
  const [tab,         setTab]         = useState<Tab>('url');
  const [urlVal,      setUrlVal]      = useState('');
  const [textVal,     setTextVal]     = useState('');
  const [imageUri,    setImageUri]    = useState<string | null>(null);
  const [imageB64,    setImageB64]    = useState<string | null>(null);
  const [imageName,   setImageName]   = useState('image.jpg');
  const [result,      setResult]      = useState<AnalysisResult | null>(null);
  const [errorMsg,    setErrorMsg]    = useState('');
  const [backendOk,   setBackendOk]   = useState<boolean | null>(null);

  useEffect(() => {
    const ping = async () => {
      try { setBackendOk((await fetch(`${API}/healthz`)).ok); }
      catch { setBackendOk(false); }
    };
    ping();
    const id = setInterval(ping, 12_000);
    return () => clearInterval(id);
  }, []);

  async function pickImage() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.85 });
    if (!r.canceled && r.assets[0]) {
      const a = r.assets[0];
      setImageUri(a.uri); setImageB64(a.base64 ?? null); setImageName(a.fileName ?? 'image.jpg');
    }
  }

  async function analyze() {
    setScreen('loading');
    try {
      let data: any;
      const headers = { 'Content-Type': 'application/json', ...(await aiHeaders()) };
      if (tab === 'url') {
        if (!urlVal.trim()) return showErr('Please enter a URL.');
        const r = await fetch(`${API}/analyze/url`, { method: 'POST', headers, body: JSON.stringify({ url: urlVal.trim(), metadata: { platform: 'mobile' } }) });
        data = await r.json();
      } else if (tab === 'text') {
        if (!textVal.trim()) return showErr('Please enter some text.');
        const r = await fetch(`${API}/analyze/text`, { method: 'POST', headers, body: JSON.stringify({ text: textVal.trim(), metadata: { platform: 'mobile' } }) });
        data = await r.json();
      } else {
        if (!imageB64) return showErr('Please select an image.');
        const r = await fetch(`${API}/analyze/image/bytes`, { method: 'POST', headers, body: JSON.stringify({ base64: imageB64, filename: imageName, metadata: { platform: 'mobile' } }) });
        data = await r.json();
      }
      if (data?.error) return showErr(typeof data.error === 'string' ? data.error : data.error.message ?? JSON.stringify(data.error));
      setResult(data); setScreen('results');
    } catch {
      showErr('Could not reach backend. Is the server running on port 8000?');
    }
  }

  function showErr(msg: string) { setErrorMsg(msg); setScreen('error'); }

  const level = result?.overall_risk?.level ?? 'unknown';
  const conf  = result?.overall_risk?.confidence ?? 0;
  const riskColor: Record<string, string> = { high: C.red, medium: C.accent, low: C.green, unknown: C.text2 };
  const riskDim:   Record<string, string> = { high: C.redDim, medium: C.accentDim, low: C.greenDim, unknown: 'transparent' };

  // ── INPUT ─────────────────────────────────────────────────────────────────
  if (screen === 'input') return (
    <SafeAreaView style={s.safe}>
      {/* Header */}
      <View style={s.header}>
        <View style={s.logoRow}>
          <View style={s.logoRing}>
            <View style={s.logoPip} />
          </View>
          <Text style={s.logoWord}>RISK<Text style={{ color: C.accent }}>LENS</Text></Text>
        </View>
        <View style={s.onlineRow}>
          <StatusDot online={backendOk} />
          <Text style={s.onlineLabel}>{backendOk === null ? 'CHECKING' : backendOk ? 'ONLINE' : 'OFFLINE'}</Text>
          <Pressable onPress={() => setScreen('settings')} style={s.settingsBtn} accessibilityRole="button">
            <Text style={s.onlineLabel}>SETTINGS</Text>
          </Pressable>
        </View>
      </View>

      {/* Hero */}
      <View style={s.hero}>
        <Text style={s.heroKicker}>CONTENT INTELLIGENCE</Text>
        <Text style={s.heroTitle}>Detect risk.{'\n'}<Text style={{ color: C.accent }}>Before it spreads.</Text></Text>
      </View>

      {/* Tabs */}
      <TabBar active={tab} onChange={setTab} />

      {/* Input */}
      <ScrollView style={s.inputScroll} keyboardShouldPersistTaps="handled" contentContainerStyle={s.inputScrollContent}>
        {tab === 'url' && (
          <View style={s.inputBlock}>
            <Text style={s.fieldLabel}>URL</Text>
            <TextInput
              style={s.field}
              value={urlVal} onChangeText={setUrlVal}
              placeholder="https://example.com/article…"
              placeholderTextColor={C.text3}
              autoCapitalize="none" autoCorrect={false}
              keyboardType="url" returnKeyType="done"
            />
            <Text style={s.fieldHint}>Paste any article, social post, or web page.</Text>
          </View>
        )}
        {tab === 'text' && (
          <View style={s.inputBlock}>
            <Text style={s.fieldLabel}>TEXT</Text>
            <TextInput
              style={[s.field, s.fieldMulti]}
              value={textVal} onChangeText={setTextVal}
              placeholder="Paste the content you want to analyze…"
              placeholderTextColor={C.text3}
              multiline textAlignVertical="top"
            />
          </View>
        )}
        {tab === 'image' && (
          <View style={s.inputBlock}>
            <Text style={s.fieldLabel}>IMAGE</Text>
            {imageUri ? (
              <View style={s.imgWrap}>
                <Image source={{ uri: imageUri }} style={s.imgPreview} resizeMode="cover" />
                <Pressable style={s.imgClear} onPress={() => { setImageUri(null); setImageB64(null); }}>
                  <Text style={s.imgClearText}>✕</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable style={s.dropZone} onPress={pickImage}>
                <Text style={s.dropGlyph}>⊞</Text>
                <Text style={s.dropTitle}>Tap to select image</Text>
                <Text style={s.dropSub}>from your photo library</Text>
              </Pressable>
            )}
          </View>
        )}
      </ScrollView>

      {/* Analyze */}
      <View style={s.analyzeWrap}>
        <Pressable
          style={({ pressed }) => [s.analyzeBtn, pressed && { opacity: 0.88 }]}
          onPress={analyze}
        >
          <Text style={s.analyzeTxt}>ANALYZE</Text>
          <View style={s.analyzeArrowBubble}>
            <Text style={s.analyzeArrow}>→</Text>
          </View>
        </Pressable>
      </View>
    </SafeAreaView>
  );

  // ── SETTINGS ──────────────────────────────────────────────────────────────
  if (screen === 'settings') return (
    <SafeAreaView style={s.safe}>
      <View style={s.header}>
        <Pressable onPress={() => setScreen('input')} style={s.backBtn} accessibilityRole="button">
          <Text style={s.backTxt}>← Back</Text>
        </Pressable>
        <Text style={s.onlineLabel}>AI SETTINGS</Text>
      </View>
      <SettingsPanel />
    </SafeAreaView>
  );

  // ── LOADING ───────────────────────────────────────────────────────────────
  if (screen === 'loading') return (
    <SafeAreaView style={s.safe}>
      <View style={s.header}>
        <View style={s.logoRow}>
          <View style={s.logoRing}><View style={s.logoPip} /></View>
          <Text style={s.logoWord}>RISK<Text style={{ color: C.accent }}>LENS</Text></Text>
        </View>
        <View style={[s.statusTag, { borderColor: C.accent }]}>
          <Text style={[s.statusTagTxt, { color: C.accent }]}>SCANNING</Text>
        </View>
      </View>
      <View style={s.center}>
        <Spinner />
        <Text style={s.loadTitle}>Analyzing content</Text>
        <Text style={s.loadSub}>This may take a moment…</Text>
      </View>
    </SafeAreaView>
  );

  // ── ERROR ─────────────────────────────────────────────────────────────────
  if (screen === 'error') return (
    <SafeAreaView style={s.safe}>
      <View style={s.header}>
        <View style={s.logoRow}>
          <View style={s.logoRing}><View style={s.logoPip} /></View>
          <Text style={s.logoWord}>RISK<Text style={{ color: C.accent }}>LENS</Text></Text>
        </View>
        <View style={[s.statusTag, { borderColor: C.red }]}>
          <Text style={[s.statusTagTxt, { color: C.red }]}>ERROR</Text>
        </View>
      </View>
      <View style={s.center}>
        <View style={s.errCircle}>
          <Text style={s.errGlyph}>!</Text>
        </View>
        <Text style={s.errMsg}>{errorMsg}</Text>
        <Pressable style={s.ghostBtn} onPress={() => setScreen('input')}>
          <Text style={s.ghostBtnTxt}>TRY AGAIN</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );

  // ── RESULTS ───────────────────────────────────────────────────────────────
  const aiData   = result?.ai_generated;
  const aiColor: Record<string, string> = { likely_ai: C.red, possibly_ai: C.accent, unclear: C.text2, likely_human: C.green };
  const aiDim:   Record<string, string> = { likely_ai: C.redDim, possibly_ai: C.accentDim, unclear: 'transparent', likely_human: C.greenDim };
  const aiLabel: Record<string, string> = { likely_ai: 'AI-GENERATED', possibly_ai: 'POSSIBLY AI', unclear: 'UNCLEAR', likely_human: 'HUMAN-WRITTEN' };
  const manip    = result?.manipulation_signals ?? {};
  const signals  = [...(manip.language_cues??[]), ...(manip.structure_cues??[]), ...(manip.source_cues??[]), ...(manip.engagement_cues??[])];
  const trans    = result?.transparency;
  const webs     = result?.web_sources ?? [];
  const rc       = riskColor[level] ?? C.text2;
  const rd       = riskDim[level]   ?? 'transparent';

  return (
    <SafeAreaView style={s.safe}>
      {/* Results header */}
      <View style={[s.resHeader, { backgroundColor: rd }]}>
        <Pressable onPress={() => setScreen('input')} style={s.backBtn}>
          <Text style={s.backTxt}>← Back</Text>
        </Pressable>
        <View style={s.riskDisplay}>
          <Text style={[s.riskWord, { color: rc }]}>{level.toUpperCase()}</Text>
          <Text style={s.riskSub}>RISK LEVEL</Text>
        </View>
        <View style={s.confCol}>
          <Text style={[s.confNum, { color: rc }]}>{Math.round(conf * 100)}%</Text>
          <Text style={s.confSub}>CONF.</Text>
        </View>
      </View>

      {/* Confidence bar */}
      <View style={s.confBar}>
        <View style={[s.confFill, { width: `${Math.round(conf * 100)}%` as any, backgroundColor: rc }]} />
      </View>

      <ScrollView style={s.resScroll} contentContainerStyle={{ paddingBottom: 48 }}>

        {/* AI chip + summary */}
        <View style={s.summaryBlock}>
          {aiData && aiData.verdict !== 'unclear' && (
            <Badge
              label={aiLabel[aiData.verdict] ?? aiData.verdict.toUpperCase()}
              color={aiColor[aiData.verdict] ?? C.text2}
              dim={aiDim[aiData.verdict] ?? 'transparent'}
            />
          )}
          {!!result?.summary && <Text style={s.summaryTxt}>{result.summary}</Text>}
        </View>

        {/* Claims */}
        {(result?.claims?.length ?? 0) > 0 && (
          <Section title={`CLAIMS  ·  ${result!.claims!.length}`} accent={rc}>
            {result!.claims!.map((c, i) => {
              const hc = c.potential_harm === 'high' ? C.red : c.potential_harm === 'medium' ? C.accent : C.green;
              return (
                <View key={i} style={[s.claimCard, { borderLeftColor: hc }]}>
                  <Text style={s.claimTxt}>{c.claim_text}</Text>
                  <View style={s.pillRow}>
                    {c.claim_type && <View style={s.pill}><Text style={s.pillTxt}>{c.claim_type}</Text></View>}
                    {c.topic      && <View style={s.pill}><Text style={s.pillTxt}>{c.topic}</Text></View>}
                    <View style={[s.pill, { borderColor: hc, backgroundColor: hc + '18' }]}>
                      <Text style={[s.pillTxt, { color: hc }]}>HARM: {(c.potential_harm ?? '').toUpperCase()}</Text>
                    </View>
                  </View>
                  {c.risk_signals?.length ? (
                    <View><Text style={s.microLabel}>RISK SIGNALS</Text>
                      {c.risk_signals.map((x, j) => <Bullet key={j} text={x} />)}</View>
                  ) : null}
                  {c.recommended_verification_steps?.length ? (
                    <View><Text style={s.microLabel}>VERIFY</Text>
                      {c.recommended_verification_steps.map((x, j) => <Bullet key={j} text={x} arrow />)}</View>
                  ) : null}
                </View>
              );
            })}
          </Section>
        )}

        {/* AI generation */}
        {aiData && (
          <Section title="AI GENERATION" accent={aiColor[aiData.verdict]}>
            <View style={[s.verdictCard, { borderColor: aiColor[aiData.verdict] ?? C.text2, backgroundColor: aiDim[aiData.verdict] ?? 'transparent' }]}>
              <Text style={[s.verdictLabel, { color: aiColor[aiData.verdict] }]}>
                {aiLabel[aiData.verdict] ?? aiData.verdict.toUpperCase()}
              </Text>
              <Text style={s.verdictConf}>{Math.round(aiData.confidence * 100)}% confidence</Text>
            </View>
            {aiData.signals?.map((x, i) => <Bullet key={i} text={x} />)}
          </Section>
        )}

        {/* Web sources */}
        {webs.length > 0 && (
          <Section title="WEB SOURCES" accent={C.text3}>
            {webs.map((e, i) => (
              <View key={i} style={s.sourceGroup}>
                <Text style={s.sourceClaim}>{e.claim}</Text>
                {e.snippets.map((x, j) => <Bullet key={j} text={x} />)}
              </View>
            ))}
          </Section>
        )}

        {/* Manipulation */}
        {signals.length > 0 && (
          <Section title="MANIPULATION SIGNALS" accent={C.red}>
            {signals.map((x, i) => <Bullet key={i} text={x} />)}
          </Section>
        )}

        {/* Transparency */}
        {trans && (
          <Section title="TRANSPARENCY">
            <View style={s.transGrid}>
              {[
                { label: 'BYLINE',   value: trans.byline_present ? 'PRESENT' : 'ABSENT', color: trans.byline_present ? C.green : C.red },
                { label: 'DATE',     value: trans.date_present   ? 'PRESENT' : 'ABSENT', color: trans.date_present   ? C.green : C.red },
                { label: 'SOURCES',  value: (trans.primary_sources_cited ?? 'unknown').toUpperCase(), color: C.text },
                { label: 'CONF.',    value: `${Math.round(conf * 100)}%`, color: rc },
              ].map((cell, i) => (
                <View key={i} style={s.transCell}>
                  <Text style={s.transCellLabel}>{cell.label}</Text>
                  <Text style={[s.transCellValue, { color: cell.color }]}>{cell.value}</Text>
                </View>
              ))}
            </View>
          </Section>
        )}

        {/* Limits */}
        {(result?.uncertainty_and_limits?.length ?? 0) > 0 && (
          <Section title="LIMITATIONS">
            {result!.uncertainty_and_limits!.map((x, i) => <Bullet key={i} text={x} />)}
          </Section>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const MONO: any = Platform.OS === 'ios' ? 'Courier New' : 'monospace';

const s = StyleSheet.create({
  safe:  { flex: 1, backgroundColor: C.bg },

  // Header
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border2,
  },
  logoRow:  { flexDirection: 'row', alignItems: 'center', gap: 9 },
  logoRing: {
    width: 26, height: 26, borderRadius: 13,
    borderWidth: 1.5, borderColor: C.accent,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: C.accent, shadowOffset: { width: 0, height: 0 }, shadowRadius: 6, shadowOpacity: 0.35,
  },
  logoPip:  { width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent },
  logoWord: { fontFamily: MONO, fontSize: 13, fontWeight: '600', letterSpacing: 2.5, color: C.text },

  onlineRow:  { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot:  { width: 6, height: 6, borderRadius: 3 },
  onlineLabel:{ fontFamily: MONO, fontSize: 9, letterSpacing: 1.5, color: C.text2 },

  settingsBtn:{ borderWidth: 1, borderColor: C.border2, borderRadius: 6, paddingHorizontal: 9, paddingVertical: 6, marginLeft: 6 },

  statusTag:    { borderWidth: 1, borderRadius: 3, paddingHorizontal: 9, paddingVertical: 3 },
  statusTagTxt: { fontFamily: MONO, fontSize: 9, fontWeight: '500', letterSpacing: 2 },

  // Hero
  hero: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 10 },
  heroKicker: { fontFamily: MONO, fontSize: 9, letterSpacing: 3, color: C.accent, marginBottom: 7 },
  heroTitle:  { fontSize: 30, fontWeight: '800', color: C.text, lineHeight: 37, letterSpacing: -0.5 },

  // Tabs
  tabBar: {
    flexDirection: 'row', marginHorizontal: 20, marginBottom: 6,
    backgroundColor: C.bg3, borderRadius: 10, padding: 3,
    position: 'relative',
  },
  tabSlider: {
    position: 'absolute', top: 3, bottom: 3,
    backgroundColor: C.bg4, borderRadius: 8,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowRadius: 3, shadowOpacity: 0.4,
    elevation: 2,
  },
  tabBtn:        { flex: 1, paddingVertical: 9, alignItems: 'center', zIndex: 1 },
  tabLabel:      { fontFamily: MONO, fontSize: 10, letterSpacing: 2, color: C.text3 },
  tabLabelActive:{ color: C.accent },

  // Input
  inputScroll:        { flex: 1 },
  inputScrollContent: { flexGrow: 1 },
  inputBlock:         { padding: 20, gap: 10 },
  fieldLabel:         { fontFamily: MONO, fontSize: 9, letterSpacing: 2.5, color: C.text2 },
  field: {
    backgroundColor: C.bg3, borderWidth: 1, borderColor: C.border2,
    borderRadius: 12, color: C.text, fontFamily: MONO,
    fontSize: 13, paddingHorizontal: 16, paddingVertical: 14,
  },
  fieldMulti: { minHeight: 150, textAlignVertical: 'top', paddingTop: 14 },
  fieldHint:  { fontFamily: MONO, fontSize: 10, color: C.text3 },

  dropZone: {
    backgroundColor: C.bg3, borderWidth: 1.5, borderStyle: 'dashed',
    borderColor: C.border2, borderRadius: 16,
    paddingVertical: 44, alignItems: 'center', gap: 8,
  },
  dropGlyph: { fontSize: 36, color: C.text3 },
  dropTitle: { fontSize: 15, fontWeight: '600', color: C.text2 },
  dropSub:   { fontFamily: MONO, fontSize: 10, color: C.text3 },

  imgWrap:    { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: C.border2 },
  imgPreview: { width: '100%', height: 200 },
  imgClear: {
    position: 'absolute', top: 10, right: 10,
    backgroundColor: 'rgba(0,0,0,0.72)', width: 28, height: 28,
    borderRadius: 14, alignItems: 'center', justifyContent: 'center',
  },
  imgClearText: { color: C.text, fontSize: 11 },

  // Analyze button
  analyzeWrap: { padding: 20, paddingTop: 12 },
  analyzeBtn: {
    backgroundColor: C.accent, borderRadius: 14,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 16, paddingLeft: 22, paddingRight: 10,
    shadowColor: C.accent, shadowOffset: { width: 0, height: 4 },
    shadowRadius: 16, shadowOpacity: 0.3, elevation: 6,
  },
  analyzeTxt: { fontFamily: MONO, fontSize: 12, fontWeight: '600', letterSpacing: 2.5, color: '#000' },
  analyzeArrowBubble: {
    backgroundColor: 'rgba(0,0,0,0.15)', borderRadius: 10,
    width: 36, height: 36, alignItems: 'center', justifyContent: 'center',
  },
  analyzeArrow: { fontSize: 18, color: '#000' },

  // Center states
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 40 },

  spinnerWrap:   { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  spinnerOuter: {
    position: 'absolute', width: 72, height: 72, borderRadius: 36,
    borderWidth: 2, borderColor: 'transparent',
    borderTopColor: C.accent, borderRightColor: C.accentDim,
  },
  spinnerInner: {
    position: 'absolute', width: 52, height: 52, borderRadius: 26,
    borderWidth: 1, borderColor: C.border2,
  },
  spinnerDot: {
    width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent,
    shadowColor: C.accent, shadowOffset: { width: 0, height: 0 }, shadowRadius: 8, shadowOpacity: 0.8,
  },
  loadTitle: { fontSize: 15, fontWeight: '600', color: C.text, letterSpacing: 0.3 },
  loadSub:   { fontFamily: MONO, fontSize: 10, color: C.text3 },

  errCircle: {
    width: 56, height: 56, borderRadius: 28,
    borderWidth: 1.5, borderColor: C.red,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.redDim,
  },
  errGlyph: { fontSize: 24, fontWeight: '700', color: C.red },
  errMsg:   { fontSize: 13, color: C.text2, textAlign: 'center', lineHeight: 20, maxWidth: 280 },
  ghostBtn: {
    borderWidth: 1, borderColor: C.border2, borderRadius: 10,
    paddingVertical: 12, paddingHorizontal: 24,
  },
  ghostBtnTxt: { fontFamily: MONO, fontSize: 10, letterSpacing: 2, color: C.text2 },

  // Results header
  resHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14,
  },
  backBtn:   { paddingVertical: 4, paddingRight: 8 },
  backTxt:   { fontFamily: MONO, fontSize: 10, letterSpacing: 1, color: C.text2 },
  riskDisplay:{ flex: 1, alignItems: 'center' },
  riskWord:  { fontSize: 26, fontWeight: '800', letterSpacing: 1 },
  riskSub:   { fontFamily: MONO, fontSize: 8, letterSpacing: 2, color: C.text3, marginTop: 2 },
  confCol:   { alignItems: 'flex-end', minWidth: 52 },
  confNum:   { fontSize: 22, fontWeight: '700' },
  confSub:   { fontFamily: MONO, fontSize: 8, letterSpacing: 2, color: C.text3, marginTop: 2 },

  confBar:   { height: 2, backgroundColor: C.border },
  confFill:  { height: '100%' },

  resScroll: { flex: 1 },

  summaryBlock: { padding: 20, gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border2 },
  summaryTxt:   { fontSize: 13, lineHeight: 21, color: C.text2, fontWeight: '300' },

  badge: {
    alignSelf: 'flex-start', borderWidth: 1, borderRadius: 20,
    paddingHorizontal: 12, paddingVertical: 5,
  },
  badgeText: { fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 1.2 },

  // Section
  section:       { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border2 },
  sectionHead:   { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 },
  sectionAccentBar: { width: 3, height: 12, borderRadius: 2, marginRight: 10 },
  sectionTitle:  { flex: 1, fontFamily: MONO, fontSize: 9, letterSpacing: 2.5, color: C.text2 },
  chevron:       { fontSize: 12, color: C.text3 },
  sectionBody:   { paddingHorizontal: 20, paddingBottom: 16, gap: 10 },

  // Bullet
  bulletRow:  { flexDirection: 'row', gap: 10, paddingVertical: 2 },
  bulletMark: { fontFamily: MONO, fontSize: 14, color: C.text3, width: 14, lineHeight: 20 },
  bulletText: { flex: 1, fontSize: 13, color: C.text2, lineHeight: 19 },

  // Claim card
  claimCard: {
    backgroundColor: C.bg3, borderWidth: 1, borderColor: C.border2,
    borderLeftWidth: 3, borderRadius: 12, padding: 14, gap: 10,
  },
  claimTxt: { fontSize: 13, color: C.text, lineHeight: 19 },
  pillRow:  { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    borderWidth: 1, borderColor: C.border2, borderRadius: 6,
    paddingHorizontal: 8, paddingVertical: 3, backgroundColor: C.bg4,
  },
  pillTxt:   { fontFamily: MONO, fontSize: 9, letterSpacing: 0.5, color: C.text2 },
  microLabel:{ fontFamily: MONO, fontSize: 9, letterSpacing: 2, color: C.text3, marginBottom: 2 },

  // Verdict card
  verdictCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 6,
  },
  verdictLabel: { fontFamily: MONO, fontSize: 11, fontWeight: '600', letterSpacing: 1 },
  verdictConf:  { fontFamily: MONO, fontSize: 11, color: C.text2 },

  // Sources
  sourceGroup: { gap: 5, paddingBottom: 8 },
  sourceClaim: { fontFamily: MONO, fontSize: 9, letterSpacing: 1.5, color: C.accent, marginBottom: 4 },

  // Transparency
  transGrid: {
    flexDirection: 'row', flexWrap: 'wrap',
    borderRadius: 12, overflow: 'hidden',
    borderWidth: 1, borderColor: C.border2, marginBottom: 8,
  },
  transCell: {
    width: '50%', backgroundColor: C.bg3,
    padding: 14, gap: 5,
    borderWidth: StyleSheet.hairlineWidth, borderColor: C.border2,
  },
  transCellLabel: { fontFamily: MONO, fontSize: 9, letterSpacing: 1.5, color: C.text2 },
  transCellValue: { fontFamily: MONO, fontSize: 13, fontWeight: '600' },
});
