import React, { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { buildGoogleConnectUrl } from '../services/backendApi';
import { useStreamStore } from '../state/useStreamStore';
import { AppConfig, StreamProfile } from '../types/stream';
import {
  createDefaultProfile,
  maskStreamKey,
  validateIngestUrl,
  validateStreamKey,
} from '../utils/validation';

interface SlotsScreenProps {
  onOpenStudio: () => void;
}

export function SlotsScreen({ onOpenStudio }: SlotsScreenProps) {
  const slotOrder = useStreamStore(s => s.slotOrder);
  const profiles = useStreamStore(s => s.profiles);
  const activeSlotId = useStreamStore(s => s.activeSlotId);
  const sessionState = useStreamStore(s => s.sessionState);
  const appConfig = useStreamStore(s => s.appConfig);
  const userEmail = useStreamStore(s => s.userEmail);
  const accessToken = useStreamStore(s => s.accessToken);
  const youtubeChannels = useStreamStore(s => s.youtubeChannels);
  const useManualKeyFallback = useStreamStore(s => s.useManualKeyFallback);

  const setActiveSlot = useStreamStore(s => s.setActiveSlot);
  const addSlot = useStreamStore(s => s.addSlot);
  const removeSlot = useStreamStore(s => s.removeSlot);
  const updateAppConfig = useStreamStore(s => s.updateAppConfig);
  const signInWithEmail = useStreamStore(s => s.signInWithEmail);
  const signOut = useStreamStore(s => s.signOut);
  const refreshYouTubeStatus = useStreamStore(s => s.refreshYouTubeStatus);
  const setUseManualKeyFallback = useStreamStore(s => s.setUseManualKeyFallback);
  const saveSlotProfile = useStreamStore(s => s.saveSlotProfile);
  const deleteSlotProfile = useStreamStore(s => s.deleteSlotProfile);

  const [configDraft, setConfigDraft] = useState<AppConfig>(appConfig);
  const [showConfig, setShowConfig] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authStatusMsg, setAuthStatusMsg] = useState<string | null>(null);
  const [busyAuth, setBusyAuth] = useState(false);

  const currentProfile =
    profiles[activeSlotId] || createDefaultProfile(activeSlotId);
  const [showAdvancedManual, setShowAdvancedManual] = useState(useManualKeyFallback);
  const [draft, setDraft] = useState<StreamProfile>(currentProfile);
  const [showKey, setShowKey] = useState(false);
  const [manualMsg, setManualMsg] = useState<string | null>(null);

  useEffect(() => {
    setConfigDraft(appConfig);
  }, [appConfig]);

  useEffect(() => {
    setDraft(profiles[activeSlotId] || createDefaultProfile(activeSlotId));
    setShowKey(false);
    setManualMsg(null);
  }, [activeSlotId, profiles]);

  const isStreaming = sessionState !== 'idle' && sessionState !== 'error';
  const urlError = validateIngestUrl(draft.ingestUrl);
  const keyError = draft.streamKey.length > 0 ? validateStreamKey(draft.streamKey) : null;

  const handleSaveConfig = async () => {
    await updateAppConfig(configDraft);
    setAuthStatusMsg('Server & Supabase config updated.');
    setShowConfig(false);
  };

  const handleSignIn = async () => {
    if (!email.trim() || password.length < 6) {
      setAuthStatusMsg('Enter a valid email and password (min 6 chars).');
      return;
    }
    setBusyAuth(true);
    setAuthStatusMsg(null);
    try {
      await signInWithEmail(email, password);
      setPassword('');
      setAuthStatusMsg('Signed in! Account ready.');
    } catch (err) {
      setAuthStatusMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusyAuth(false);
    }
  };

  const handleConnectYouTube = async () => {
    if (!accessToken || !appConfig.backendUrl) {
      setAuthStatusMsg('Sign in first to connect a YouTube channel.');
      return;
    }
    const url = buildGoogleConnectUrl(
      appConfig.backendUrl,
      accessToken,
      activeSlotId,
    );
    await Linking.openURL(url);
  };

  const handleRefreshChannels = async () => {
    try {
      await refreshYouTubeStatus();
      setAuthStatusMsg('YouTube channel status refreshed.');
    } catch (err) {
      setAuthStatusMsg(
        err instanceof Error ? err.message : 'Failed to refresh status.',
      );
    }
  };

  const handleAddSlot = async () => {
    await addSlot();
  };

  const handleDeleteSlot = () => {
    if (slotOrder.length <= 1) {
      Alert.alert('Cannot Delete', 'At least one slot must remain.');
      return;
    }
    Alert.alert(
      'Delete Slot',
      `Delete ${currentProfile.label} and disconnect its YouTube channel?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await removeSlot(activeSlotId);
          },
        },
      ],
    );
  };

  const handleSaveManual = async () => {
    const uErr = validateIngestUrl(draft.ingestUrl);
    const kErr = validateStreamKey(draft.streamKey);
    if (uErr || kErr) {
      setManualMsg(uErr || kErr);
      return;
    }
    await saveSlotProfile(draft);
    setManualMsg('Emergency manual key saved to Android Keystore.');
  };

  const handleDeleteManual = () => {
    Alert.alert('Clear Manual Key', `Clear manual key for ${draft.label}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          await deleteSlotProfile(activeSlotId);
          setManualMsg('Manual slot cleared.');
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Account</Text>
          <Pressable onPress={() => setShowConfig(v => !v)}>
            <Text style={styles.linkText}>
              {showConfig ? 'Hide Server' : 'Server Config'}
            </Text>
          </Pressable>
        </View>

        {showConfig ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.fieldLabel}>Backend URL (Inbuilt)</Text>
            <TextInput
              style={styles.input}
              value={configDraft.backendUrl}
              onChangeText={backendUrl =>
                setConfigDraft(prev => ({ ...prev, backendUrl }))
              }
              placeholder="https://stream-app-xyzn.onrender.com"
              placeholderTextColor="#6B7280"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Text style={styles.fieldLabel}>Supabase URL (Inbuilt)</Text>
            <TextInput
              style={styles.input}
              value={configDraft.supabaseUrl}
              onChangeText={supabaseUrl =>
                setConfigDraft(prev => ({ ...prev, supabaseUrl }))
              }
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Text style={styles.fieldLabel}>Supabase Anon Key (Inbuilt)</Text>
            <TextInput
              style={styles.input}
              value={configDraft.supabaseAnonKey}
              onChangeText={supabaseAnonKey =>
                setConfigDraft(prev => ({ ...prev, supabaseAnonKey }))
              }
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Pressable onPress={handleSaveConfig} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Save Override</Text>
            </Pressable>
          </View>
        ) : null}

        {userEmail ? (
          <View style={styles.signedInBox}>
            <Text style={styles.signedInText}>Signed in: {userEmail}</Text>
            <Pressable onPress={signOut}>
              <Text style={styles.dangerLink}>Sign Out</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.sectionBlock}>
            <Text style={styles.mutedText}>
              Enter your email & password — new accounts are created automatically.
            </Text>
            <Text style={styles.fieldLabel}>Email</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="you@gmail.com"
              placeholderTextColor="#6B7280"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <Text style={styles.fieldLabel}>Password (min 6 chars)</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor="#6B7280"
              secureTextEntry
            />
            <Pressable
              onPress={handleSignIn}
              disabled={busyAuth}
              style={[styles.primaryBtn, busyAuth && styles.disabledBtn]}>
              <Text style={styles.primaryBtnText}>
                {busyAuth ? 'Signing In...' : 'Sign In / Create Account'}
              </Text>
            </Pressable>
          </View>
        )}

        {authStatusMsg ? (
          <Text style={styles.statusText}>{authStatusMsg}</Text>
        ) : null}
      </View>

      <View style={styles.rowBetween}>
        <Text style={styles.sectionLabel}>Slots & YouTube Channels</Text>
        <Pressable
          onPress={handleAddSlot}
          disabled={isStreaming}
          style={styles.addSlotBtn}>
          <Text style={styles.addSlotText}>+ Add Slot</Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.slotScroll}
        contentContainerStyle={styles.slotRow}>
        {slotOrder.map(id => {
          const isSelected = id === activeSlotId;
          const channel = youtubeChannels[id];
          const label = profiles[id]?.label || id;
          return (
            <Pressable
              key={id}
              disabled={isStreaming}
              onPress={() => setActiveSlot(id)}
              style={[
                styles.slotChip,
                isSelected && styles.slotChipActive,
                isStreaming && styles.disabledBtn,
              ]}>
              <Text
                style={[
                  styles.slotChipTitle,
                  isSelected && styles.slotChipTitleActive,
                ]}>
                {label}
              </Text>
              <Text style={styles.slotChipSub} numberOfLines={1}>
                {channel || 'Not connected'}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>
            {currentProfile.label} — YouTube OAuth
          </Text>
          {slotOrder.length > 1 ? (
            <Pressable onPress={handleDeleteSlot} disabled={isStreaming}>
              <Text style={styles.dangerLink}>Delete Slot</Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={styles.mutedText}>
          Status:{' '}
          {youtubeChannels[activeSlotId]
            ? `Connected (${youtubeChannels[activeSlotId]})`
            : 'Not connected'}
        </Text>
        <View style={styles.actionRow}>
          <Pressable
            onPress={handleConnectYouTube}
            disabled={!accessToken || isStreaming}
            style={[
              styles.primaryBtn,
              (!accessToken || isStreaming) && styles.disabledBtn,
            ]}>
            <Text style={styles.primaryBtnText}>Connect YouTube</Text>
          </Pressable>
          <Pressable
            onPress={handleRefreshChannels}
            disabled={!accessToken}
            style={[styles.secondaryBtn, !accessToken && styles.disabledBtn]}>
            <Text style={styles.secondaryBtnText}>Refresh</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.advancedCard}>
        <Pressable
          onPress={() => setShowAdvancedManual(v => !v)}
          style={styles.rowBetween}>
          <Text style={styles.advancedTitle}>
            Manual Key (Advanced / Emergency)
          </Text>
          <Text style={styles.linkText}>
            {showAdvancedManual ? 'Hide' : 'Show'}
          </Text>
        </Pressable>

        {showAdvancedManual ? (
          <View style={styles.sectionBlock}>
            <View style={styles.rowBetween}>
              <Text style={styles.mutedText}>
                Use manual Keystore key instead of Go-Live API
              </Text>
              <Switch
                value={useManualKeyFallback}
                onValueChange={setUseManualKeyFallback}
                disabled={isStreaming}
              />
            </View>

            <Text style={styles.fieldLabel}>RTMPS Ingest URL</Text>
            <TextInput
              style={[styles.input, urlError ? styles.inputError : null]}
              value={draft.ingestUrl}
              onChangeText={ingestUrl => setDraft(prev => ({ ...prev, ingestUrl }))}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isStreaming}
            />
            {urlError ? <Text style={styles.errorText}>{urlError}</Text> : null}

            <View style={styles.rowBetween}>
              <Text style={styles.fieldLabel}>
                Stream Key ({maskStreamKey(draft.streamKey)})
              </Text>
              <Pressable onPress={() => setShowKey(v => !v)}>
                <Text style={styles.linkText}>{showKey ? 'Hide' : 'Show'}</Text>
              </Pressable>
            </View>
            <TextInput
              style={[styles.input, keyError ? styles.inputError : null]}
              value={draft.streamKey}
              onChangeText={streamKey => setDraft(prev => ({ ...prev, streamKey }))}
              secureTextEntry={!showKey}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isStreaming}
            />
            {keyError ? <Text style={styles.errorText}>{keyError}</Text> : null}
            {manualMsg ? <Text style={styles.statusText}>{manualMsg}</Text> : null}

            <View style={styles.actionRow}>
              <Pressable
                onPress={handleSaveManual}
                disabled={isStreaming}
                style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>Save Key</Text>
              </Pressable>
              <Pressable
                onPress={handleDeleteManual}
                disabled={isStreaming}
                style={styles.dangerBtn}>
                <Text style={styles.dangerBtnText}>Clear</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      <Pressable onPress={onOpenStudio} style={styles.studioLinkBtn}>
        <Text style={styles.studioLinkText}>Open Live Studio →</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0F17' },
  content: { padding: 16, paddingBottom: 36 },
  card: {
    backgroundColor: '#151B26',
    borderColor: '#263042',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  advancedCard: {
    backgroundColor: '#111620',
    borderColor: '#1F2937',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginTop: 4,
  },
  cardTitle: { color: '#F9FAFB', fontWeight: '700', fontSize: 15 },
  advancedTitle: { color: '#9CA3AF', fontWeight: '700', fontSize: 13 },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionBlock: { marginTop: 10 },
  sectionLabel: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  addSlotBtn: {
    backgroundColor: '#182438',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 8,
  },
  addSlotText: { color: '#60A5FA', fontSize: 12, fontWeight: '700' },
  fieldLabel: {
    color: '#D1D5DB',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 5,
    marginTop: 8,
  },
  input: {
    backgroundColor: '#0E131C',
    borderColor: '#2D3748',
    borderWidth: 1,
    borderRadius: 8,
    color: '#F9FAFB',
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  inputError: { borderColor: '#EF4444' },
  errorText: { color: '#FCA5A5', fontSize: 12, marginTop: 4 },
  statusText: { color: '#93C5FD', fontSize: 12, marginTop: 10 },
  mutedText: { color: '#9CA3AF', fontSize: 12, marginTop: 4 },
  linkText: { color: '#60A5FA', fontSize: 12, fontWeight: '700' },
  dangerLink: { color: '#FCA5A5', fontSize: 12, fontWeight: '700' },
  signedInBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    backgroundColor: '#0E131C',
    padding: 10,
    borderRadius: 8,
  },
  signedInText: { color: '#34D399', fontSize: 13, fontWeight: '600' },
  slotScroll: { marginBottom: 14 },
  slotRow: { flexDirection: 'row', gap: 8 },
  slotChip: {
    minWidth: 110,
    backgroundColor: '#151B26',
    borderColor: '#263042',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  slotChipActive: { borderColor: '#3B82F6', backgroundColor: '#182438' },
  slotChipTitle: { color: '#E5E7EB', fontWeight: '700', fontSize: 13 },
  slotChipTitleActive: { color: '#60A5FA' },
  slotChipSub: { color: '#9CA3AF', fontSize: 11, marginTop: 3 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  primaryBtn: {
    flex: 1,
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#1F2937',
    borderColor: '#374151',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryBtnText: { color: '#E5E7EB', fontWeight: '600', fontSize: 13 },
  dangerBtn: {
    backgroundColor: '#3B181E',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 8,
  },
  dangerBtnText: { color: '#FCA5A5', fontWeight: '700', fontSize: 13 },
  disabledBtn: { opacity: 0.5 },
  studioLinkBtn: { marginTop: 16, paddingVertical: 12, alignItems: 'center' },
  studioLinkText: { color: '#60A5FA', fontWeight: '700', fontSize: 14 },
});
