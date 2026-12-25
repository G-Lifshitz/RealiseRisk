import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import * as settings from '@/lib/settings';

const MAX_SUGGESTIONS = 12;

export function SettingsPanel() {
  const [list, setList] = useState<settings.Provider[]>([]);
  const [info, setInfo] = useState<settings.Provider | null>(null);
  const [key, setKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<settings.Model[]>([]);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; color?: string }>({ text: 'Loading…' });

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
      setStatus({ text: e instanceof Error ? e.message : 'Something went wrong.', color: RED });
    }
  }, []);

  useEffect(() => {
    run(async () => {
      const [{ providers, default_provider }, chosen] = await Promise.all([settings.providers(), settings.selected()]);
      setList(providers);
      const find = (id: string | null) => providers.find(p => p.id === id);
      await show(find(chosen) ?? find(default_provider) ?? providers[0]);
    });
  }, [run, show]);

  if (!info) return <Text style={[s.note, s.content]}>{status.text}</Text>;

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
      setStatus({ text: `Works. ${found.length} models to choose from.`, color: GREEN });
    } finally {
      setBusy(false);
    }
  });

  const search = models.some(m => m.id === model) ? '' : model.trim().toLowerCase();
  const suggestions = models.filter(m => `${m.id} ${m.name}`.toLowerCase().includes(search)).slice(0, MAX_SUGGESTIONS);

  return (
    <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Text style={s.label}>AI PROVIDER</Text>
      <View style={s.wrap}>
        {list.map(p => (
          <Chip key={p.id} text={p.name} on={p.id === info.id} onPress={() => run(async () => {
            await settings.select(p.id);
            await show(p);
          })} />
        ))}
      </View>

      {info.custom_base_url && (
        <>
          <Text style={s.label}>BASE URL</Text>
          <TextInput
            style={s.field} value={baseUrl} onChangeText={setBaseUrl} onBlur={() => save({ baseUrl: baseUrl.trim() })}
            placeholder={info.default_base_url ?? 'https://example.com/v1'} placeholderTextColor={DIM}
            autoCapitalize="none" autoCorrect={false} keyboardType="url"
          />
        </>
      )}

      <Text style={s.label}>API KEY</Text>
      <TextInput
        style={s.field} value={key} onChangeText={setKey} onBlur={() => save({ key })}
        placeholder={info.server_key ? 'Not needed, the backend has a key' : info.needs_key ? 'Paste your key' : 'Optional'}
        placeholderTextColor={DIM} secureTextEntry={!showKey}
        autoCapitalize="none" autoCorrect={false} autoComplete="off" accessibilityLabel="API key"
      />
      <View style={s.wrap}>
        <Chip text={showKey ? 'Hide' : 'Show'} onPress={() => setShowKey(v => !v)} />
        <Chip text="Test key" onPress={busy ? undefined : test} />
        <Chip text="Remove key" onPress={() => run(async () => {
          await settings.removeKey(info.id);
          await show(info);
          setStatus({ text: 'Key removed.' });
        })} />
        {!!info.key_url && <Chip text="Get a key" onPress={() => Linking.openURL(info.key_url!)} />}
      </View>
      {!!status.text && <Text style={[s.note, !!status.color && { color: status.color }]}>{status.text}</Text>}

      <Text style={s.label}>MODEL</Text>
      <TextInput
        style={s.field} value={model} onChangeText={setModel} onBlur={() => save({ model: model.trim() })}
        placeholder={info.default_model ? `Default (${info.default_model})` : 'Test first, then pick a model'}
        placeholderTextColor={DIM} autoCapitalize="none" autoCorrect={false}
      />
      <View style={s.wrap}>
        {suggestions.map(m => (
          <Chip key={m.id} text={m.name} on={m.id === model} onPress={() => { setModel(m.id); save({ model: m.id }); }} />
        ))}
      </View>

      {settings.CAN_FORGET && (
        <View style={s.wrap}>
          <Chip text={remember ? '✓ Remember on this device' : 'Remember on this device'} on={remember} onPress={() => run(async () => {
            await settings.setRemember(!remember);
            setRemember(!remember);
          })} />
        </View>
      )}
      <Text style={s.note}>{settings.storageNote(remember, info.custom_base_url ? 'the base URL above' : info.name)}</Text>
    </ScrollView>
  );
}

function Chip({ text, on, onPress }: { text: string; on?: boolean; onPress?: () => void }) {
  return (
    <Pressable style={[s.chip, on && s.chipOn]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!on }}>
      <Text style={[s.chipText, on && { color: ACCENT }]}>{text}</Text>
    </Pressable>
  );
}

const ACCENT = '#e8a020';
const RED = '#d64040';
const GREEN = '#3aaf6e';
const DIM = '#7a7570';
const MONO = Platform.OS === 'ios' ? 'Courier New' : 'monospace';

const s = StyleSheet.create({
  content: { padding: 20, gap: 10 },
  label: { fontFamily: MONO, fontSize: 9, letterSpacing: 2.5, color: '#a09a92', marginTop: 8 },
  field: {
    backgroundColor: '#161616', borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 12,
    color: '#f2ede5', fontFamily: MONO, fontSize: 13, paddingHorizontal: 16, paddingVertical: 14,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  chipOn: { borderColor: ACCENT },
  chipText: { fontSize: 12, color: '#a09a92' },
  note: { fontSize: 12, lineHeight: 18, color: '#a09a92' },
});
