import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, Text, TextInput, View } from 'react-native';

import { LOOKS } from '@/lib/looks';
import * as settings from '@/lib/settings';
import { lookUpNote } from '@/lib/ui/checks';

import { Link } from './link';
import { makeStyles, useChooseLook, useLook } from './theme';

const MAX_SUGGESTIONS = 12;

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const s = useStyles();
  const { C, type } = useLook();
  const [list, setList] = useState<settings.Provider[]>([]);
  const [info, setInfo] = useState<settings.Provider | null>(null);
  const [key, setKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<settings.Model[]>([]);
  const [remember, setRemember] = useState(false);
  const [looksUp, setLooksUp] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; tone?: 'high' | 'low' }>({ text: 'Loading…' });

  const show = useCallback(async (next: settings.Provider) => {
    const saved = await settings.load(next.id);
    setInfo(next);
    setKey(saved.key ?? '');
    setShowKey(false);
    setBaseUrl(saved.baseUrl ?? '');
    setModel(saved.model ?? '');
    setModels([]);
    setRemember(await settings.remembered());
    setStatus({ text: next.capabilities.video ? '' : `${next.name} can't transcribe videos. Everything else works.` });
  }, []);

  /** Run an action, and show the reason if it fails. */
  const run = useCallback(async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : 'Something went wrong.', tone: 'high' });
    }
  }, []);

  useEffect(() => {
    run(async () => {
      const [{ providers, default_provider }, chosen] = await Promise.all([settings.providers(), settings.selected()]);
      setList(providers);
      setLooksUp(await settings.looksUp());
      const find = (id: string | null) => providers.find(p => p.id === id);
      await show(find(chosen) ?? find(default_provider) ?? providers[0]);
    });
  }, [run, show]);

  const header = (
    <>
      <View style={s.header}>
        <Text style={type.head} accessibilityRole="header">Settings</Text>
        <Link text="Close" onPress={onClose} />
      </View>
      <Looks />
      <Text style={type.bold}>AI provider</Text>
    </>
  );
  if (!info) return <View style={s.panel}>{header}<Text style={type.body}>{status.text}</Text></View>;

  const save = (fields: settings.Saved) => run(async () => {
    await settings.select(info.id); // first, so that a tap on another provider wins
    await settings.save(info.id, fields);
  });

  const test = () => run(async () => {
    setBusy(true);
    setStatus({ text: 'Testing…' });
    try {
      await settings.save(info.id, { key, baseUrl: baseUrl.trim(), model: model.trim() });
      await settings.select(info.id);
      const found = await settings.test(info.id);
      setModels(found);
      setStatus({ text: found.length ? `Works. ${found.length} models to choose from.` : 'Connected, but no models were found.', tone: 'low' });
    } finally {
      setBusy(false);
    }
  });

  const search = models.some(m => m.id === model) ? '' : model.trim().toLowerCase();
  const suggestions = models.filter(m => `${m.id} ${m.name}`.toLowerCase().includes(search)).slice(0, MAX_SUGGESTIONS);

  return (
    <View style={s.panel}>
      {header}
      <View style={s.providers} accessibilityRole="radiogroup">
        {list.map(p => (
          <Pressable key={p.id} style={s.provider} accessibilityRole="radio" accessibilityState={{ checked: p.id === info.id }}
            onPress={() => run(async () => {
              await settings.select(p.id);
              await show(p);
            })}>
            <View style={[s.dot, p.id === info.id && s.dotOn]} />
            <Text style={[type.body, s.fill]}>{p.name}</Text>
          </Pressable>
        ))}
      </View>

      {info.custom_base_url && (
        <View style={s.group}>
          <Text style={type.bold}>Base URL</Text>
          <TextInput
            style={s.field} value={baseUrl} onChangeText={setBaseUrl} onBlur={() => save({ baseUrl: baseUrl.trim() })}
            placeholder={info.default_base_url ?? 'https://example.com/v1'} placeholderTextColor={C.unread}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel="Base URL"
          />
        </View>
      )}

      <View style={s.group}>
        <Text style={type.bold}>API key</Text>
        <View style={s.row}>
          <TextInput
            style={[s.field, s.fill]} value={key} onChangeText={setKey} onBlur={() => save({ key })}
            placeholder={info.server_key ? 'Not needed, the backend has a key' : info.needs_key ? 'Paste your key' : 'Optional'}
            placeholderTextColor={C.unread} secureTextEntry={!showKey}
            autoCapitalize="none" autoCorrect={false} autoComplete="off" accessibilityLabel="API key"
          />
          <Link text={showKey ? 'Hide' : 'Show'} onPress={() => setShowKey(v => !v)} />
        </View>
      </View>
      <View style={s.row}>
        <Pressable style={s.test} onPress={test} disabled={busy} accessibilityRole="button">
          <Text style={[type.bold, busy && { color: C.soft }]}>Test key</Text>
        </Pressable>
        {!!key && (
          <Link text="Remove key" onPress={() => run(async () => {
            await settings.removeKey(info.id);
            await show(info);
            setStatus({ text: 'Key removed.' });
          })} />
        )}
        {!!info.key_url && <Link text="Get a key" onPress={() => Linking.openURL(info.key_url!)} />}
      </View>
      {!!status.text && (
        <Text style={[type.body, status.tone && { color: C[status.tone] }]} accessibilityLiveRegion="polite">{status.text}</Text>
      )}

      <View style={s.group}>
        <Text style={type.bold}>Model</Text>
        <TextInput
          style={s.field} value={model} onChangeText={setModel} onBlur={() => save({ model: model.trim() })}
          placeholder={info.default_model ? `Default (${info.default_model})` : 'Test first, then pick a model'}
          placeholderTextColor={C.unread} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Model"
        />
        <View style={s.models}>
          {suggestions.map(m => (
            <Link key={m.id} text={m.name} expanded={m.id === model} onPress={() => { setModel(m.id); save({ model: m.id }); }} />
          ))}
        </View>
      </View>

      {settings.CAN_FORGET && (
        <Check text="Remember on this device" on={remember} onPress={() => run(async () => {
          await settings.setRemember(!remember);
          setRemember(!remember);
        })} />
      )}
      <Text style={type.soft}>{settings.storageNote(remember, info.custom_base_url ? 'the base URL above' : info.name)}</Text>

      <Check text="Look up claims in other sources" on={looksUp} onPress={() => run(async () => {
        await settings.setLooksUp(!looksUp);
        setLooksUp(!looksUp);
      })} />
      <Text style={type.soft}>{lookUpNote(info)}</Text>
    </View>
  );
}

const LOOK_NAMES = { tabloid: 'Tabloid', receipts: 'Receipts' };

/** Both looks as small pictures. */
function Looks() {
  const s = useStyles();
  const { id: now, type } = useLook();
  const choose = useChooseLook();
  return (
    <View style={s.group}>
      <Text style={type.bold}>Look</Text>
      <View style={s.looks} accessibilityRole="radiogroup">
        {LOOKS.map(id => (
          <Pressable key={id} style={s.look} accessibilityRole="radio" accessibilityState={{ checked: id === now }}
            accessibilityLabel={LOOK_NAMES[id]} onPress={() => choose(id)}>
            <View style={[s.frame, id === now && s.frameOn]}>
              <View style={[s.mini, { backgroundColor: id === 'tabloid' ? '#fff' : '#f5bf2b' }]}>
                <View style={{ height: 16, backgroundColor: id === 'tabloid' ? '#d8121f' : '#1a1a1a' }} />
                {id === 'tabloid' ? (
                  <View style={s.miniPage}><View style={s.miniHead} /><View style={[s.miniHead, s.short]} /><View style={s.miniButton} /></View>
                ) : (
                  <View style={s.miniPaper}>
                    {[0, 1, 2, 3].map(i => <View key={i} style={s.miniLine} />)}
                    <View style={[s.miniButton, s.thin]} />
                  </View>
                )}
              </View>
            </View>
            <Text style={id === now ? type.bold : type.body}>{LOOK_NAMES[id]}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Check({ text, on, onPress }: { text: string; on: boolean; onPress: () => void }) {
  const s = useStyles();
  const { type } = useLook();
  return (
    <Pressable style={s.row} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={onPress}>
      <View style={s.box}>{on && <View style={s.boxOn} />}</View>
      <Text style={type.body}>{text}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(({ C, F, edge, pad, type }) => ({
  panel: { backgroundColor: C.between, marginHorizontal: edge, paddingHorizontal: pad, paddingTop: 18, paddingBottom: 30, gap: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  fill: { flex: 1 },
  group: { gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 18, rowGap: 10 },
  providers: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 },
  provider: { width: '50%', flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 8 },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: C.edge, backgroundColor: C.paper },
  dotOn: { borderWidth: 5, borderColor: C.accent },
  field: {
    borderWidth: 1, borderColor: C.edge, backgroundColor: C.paper, color: C.ink,
    fontFamily: F.text, fontSize: type.body.fontSize, paddingHorizontal: 12, paddingVertical: 11,
  },
  test: { borderWidth: 1, borderColor: C.edge, backgroundColor: C.paper, paddingHorizontal: 18, paddingVertical: 9 },
  models: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, rowGap: 8 },
  box: { width: 18, height: 18, borderWidth: 1.5, borderColor: C.edge, backgroundColor: C.paper, alignItems: 'center', justifyContent: 'center' },
  looks: { flexDirection: 'row', gap: 12, marginLeft: -5 },
  look: { gap: 3, alignItems: 'flex-start' },
  frame: { padding: 2, borderWidth: 3, borderColor: 'transparent' },
  frameOn: { borderColor: C.ink },
  mini: { width: 122, height: 84, overflow: 'hidden' },
  miniPage: { flex: 1, padding: 9, gap: 5 },
  miniHead: { height: 10, width: 84, backgroundColor: '#111' },
  short: { width: 60 },
  miniButton: { height: 14, backgroundColor: '#111', marginTop: 'auto' },
  thin: { height: 9 },
  miniPaper: { height: 60, marginHorizontal: 22, padding: 9, gap: 5, backgroundColor: '#fff' },
  miniLine: { height: 2, backgroundColor: '#777' },
  boxOn: { width: 10, height: 10, backgroundColor: C.accent },
}));
