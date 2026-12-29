import React, { useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StreamBridge } from '../native/StreamBridge';
import {
  completeYouTubeStream,
  createYouTubeStream,
} from '../services/backendApi';
import { useStreamStore } from '../state/useStreamStore';
import {
  AspectRatio,
  AudioMode,
  PrivacyStatus,
  ResolutionPreset,
  SourceMode,
} from '../types/stream';
import { requestStreamPermissions } from '../utils/permissions';
import {
  createDefaultProfile,
  RESOLUTION_PRESETS,
  validateIngestUrl,
  validateStreamKey,
} from '../utils/validation';

interface LiveStudioScreenProps {
  onOpenSlots: () => void;
  onOpenPreview: () => void;
}

const PRIVACY_OPTIONS: PrivacyStatus[] = ['unlisted', 'public', 'private'];
const RESOLUTION_OPTIONS: ResolutionPreset[] = [
  '720p30',
  '720p60',
  '1080p30',
  '1080p60',
  '1080p60_10m',
  '1080p60_12m',
];
const ASPECT_OPTIONS: { value: AspectRatio; label: string }[] = [
  { value: '16:9', label: '16:9 Landscape' },
  { value: '9:16', label: '9:16 Shorts' },
];
const AUDIO_OPTIONS: { value: AudioMode; label: string }[] = [
  { value: 'game_and_mic', label: 'Game + Mic' },
  { value: 'game_only', label: 'Game Only' },
  { value: 'mic_only', label: 'Mic Only' },
];

function formatDuration(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return [hrs, mins, secs].map(v => String(v).padStart(2, '0')).join(':');
}

export function LiveStudioScreen({
  onOpenSlots,
  onOpenPreview,
}: LiveStudioScreenProps) {
  const profiles = useStreamStore(s => s.profiles);
  const activeSlotId = useStreamStore(s => s.activeSlotId);
  const appConfig = useStreamStore(s => s.appConfig);
  const accessToken = useStreamStore(s => s.accessToken);
  const youtubeChannels = useStreamStore(s => s.youtubeChannels);
  const useManualKeyFallback = useStreamStore(s => s.useManualKeyFallback);

  const streamTitle = useStreamStore(s => s.streamTitle);
  const streamDescription = useStreamStore(s => s.streamDescription);
  const privacyStatus = useStreamStore(s => s.privacyStatus);
  const thumbnailBase64 = useStreamStore(s => s.thumbnailBase64);
  const thumbnailMimeType = useStreamStore(s => s.thumbnailMimeType);
  const activeBroadcastId = useStreamStore(s => s.activeBroadcastId);
  const activeWatchUrl = useStreamStore(s => s.activeWatchUrl);

  const sessionState = useStreamStore(s => s.sessionState);
  const elapsedSeconds = useStreamStore(s => s.elapsedSeconds);
  const currentBitrateKbps = useStreamStore(s => s.currentBitrateKbps);
  const droppedFrames = useStreamStore(s => s.droppedFrames);
  const currentFps = useStreamStore(s => s.currentFps);
  const reconnectAttempt = useStreamStore(s => s.reconnectAttempt);
  const lastError = useStreamStore(s => s.lastError);

  const saveSlotProfile = useStreamStore(s => s.saveSlotProfile);
  const setSessionState = useStreamStore(s => s.setSessionState);
  const setStreamMeta = useStreamStore(s => s.setStreamMeta);
  const setThumbnail = useStreamStore(s => s.setThumbnail);
  const setActiveBroadcast = useStreamStore(s => s.setActiveBroadcast);

  const [localError, setLocalError] = useState<string | null>(null);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [hasOverlay, setHasOverlay] = useState(true);

  useEffect(() => {
    StreamBridge.hasOverlayPermission()
      .then(setHasOverlay)
      .catch(() => setHasOverlay(true));
  }, []);

  const profile = profiles[activeSlotId] || createDefaultProfile(activeSlotId);
  const isStreaming = sessionState !== 'idle' && sessionState !== 'error';

  const handleSourceChange = async (sourceMode: SourceMode) => {
    if (isStreaming) return;
    await saveSlotProfile({ ...profile, sourceMode });
  };

  const handleAspectChange = async (aspectRatio: AspectRatio) => {
    if (isStreaming) return;
    await saveSlotProfile({ ...profile, aspectRatio });
  };

  const handleAudioChange = async (audioMode: AudioMode) => {
    if (isStreaming) return;
    await saveSlotProfile({ ...profile, audioMode });
  };

  const handlePresetChange = async (resolution: ResolutionPreset) => {
    if (isStreaming) return;
    const preset = RESOLUTION_PRESETS[resolution];
    await saveSlotProfile({
      ...profile,
      resolution,
      fps: preset.fps,
      bitrateKbps: preset.bitrateKbps,
    });
  };

  const handlePickThumbnail = async () => {
    if (isStreaming) return;
    setLocalError(null);
    try {
      const picked = await StreamBridge.pickImageBase64();
      if (picked?.base64) {
        setThumbnail(picked.base64, picked.mimeType);
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to pick thumbnail image.',
      );
    }
  };

  const handleStartStop = async () => {
    setLocalError(null);

    if (isStreaming) {
      await StreamBridge.stopStream();
      setSessionState('idle', { errorMessage: null });
      if (activeBroadcastId && accessToken && appConfig.backendUrl) {
        await completeYouTubeStream(
          appConfig.backendUrl,
          accessToken,
          activeBroadcastId,
          activeSlotId,
        ).catch(() => {});
      }
      setActiveBroadcast(null, null);
      return;
    }

    const perm = await requestStreamPermissions(profile.sourceMode);
    if (!perm.granted) {
      setLocalError(
        `Missing Android permissions: ${perm.missing.join(', ')}`,
      );
      return;
    }

    if (useManualKeyFallback) {
      const urlErr = validateIngestUrl(profile.ingestUrl);
      const keyErr = validateStreamKey(profile.streamKey);
      if (urlErr || keyErr) {
        setLocalError(urlErr || keyErr || 'Configure manual key in Slots.');
        return;
      }
      try {
        setSessionState('connecting', { errorMessage: null });
        const preset = RESOLUTION_PRESETS[profile.resolution];
        await StreamBridge.startStream({
          ...profile,
          fps: preset.fps,
          bitrateKbps: preset.bitrateKbps,
        });
      } catch (err) {
        setSessionState('error', {
          errorMessage:
            err instanceof Error ? err.message : 'Failed to start RTMPS stream.',
        });
      }
      return;
    }

    if (!streamTitle.trim()) {
      setLocalError('Enter a stream Title before going live.');
      return;
    }
    if (!accessToken || !appConfig.backendUrl) {
      setLocalError('Sign in first under Slots & Keys.');
      return;
    }

    setIsProvisioning(true);
    try {
      setSessionState('connecting', { errorMessage: null });
      const created = await createYouTubeStream(appConfig.backendUrl, accessToken, {
        slotId: activeSlotId,
        title: streamTitle.trim(),
        description: streamDescription.trim(),
        privacyStatus,
        resolutionCap: profile.resolution,
        thumbnailBase64: thumbnailBase64 || undefined,
        thumbnailMimeType: thumbnailMimeType || undefined,
      });

      setActiveBroadcast(created.broadcastId, created.watchUrl);

      const preset = RESOLUTION_PRESETS[profile.resolution];
      await StreamBridge.startStream({
        ...profile,
        fps: preset.fps,
        bitrateKbps: preset.bitrateKbps,
        ingestUrl: created.ingestUrl,
        streamKey: created.streamKey,
      });
    } catch (err) {
      setSessionState('error', {
        errorMessage:
          err instanceof Error ? err.message : 'Failed to create or start live stream.',
      });
    } finally {
      setIsProvisioning(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      {/* Live Status Bar */}
      <View style={styles.liveCard}>
        <View style={styles.rowBetween}>
          <View style={styles.channelWrap}>
            <View
              style={[
                styles.dot,
                sessionState === 'live'
                  ? styles.dotLive
                  : sessionState === 'connecting' || sessionState === 'reconnecting'
                    ? styles.dotWarn
                    : styles.dotIdle,
              ]}
            />
            <View>
              <Text style={styles.channelTitle}>
                {profile.label} •{' '}
                {useManualKeyFallback
                  ? 'Manual Key'
                  : youtubeChannels[activeSlotId] || 'Not Connected'}
              </Text>
              <Text style={styles.channelSub}>
                {sessionState === 'reconnecting'
                  ? `Reconnecting (${reconnectAttempt}/4)`
                  : sessionState.toUpperCase()}{' '}
                • {formatDuration(elapsedSeconds)} • {currentBitrateKbps} kbps •{' '}
                {currentFps} fps • {droppedFrames} drop
              </Text>
            </View>
          </View>
          <Pressable onPress={onOpenSlots} disabled={isStreaming}>
            <Text style={[styles.linkText, isStreaming && styles.muted]}>
              Switch
            </Text>
          </Pressable>
        </View>
      </View>

      {activeWatchUrl ? (
        <Pressable
          onPress={() => Linking.openURL(activeWatchUrl)}
          style={styles.watchBox}>
          <Text style={styles.watchTitle}>Watch Live on YouTube →</Text>
          <Text style={styles.watchUrl} numberOfLines={1}>
            {activeWatchUrl}
          </Text>
        </Pressable>
      ) : null}

      {(localError || lastError) && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{localError || lastError}</Text>
        </View>
      )}

      {!hasOverlay && profile.sourceMode === 'screen' ? (
        <Pressable
          onPress={async () => {
            await StreamBridge.requestOverlayPermission();
            setTimeout(() => {
              StreamBridge.hasOverlayPermission().then(setHasOverlay).catch(() => {});
            }, 1500);
          }}
          style={styles.overlayPromptBtn}>
          <Text style={styles.overlayPromptText}>
            Enable Floating Control Overlay (Stop / Mic over Game) →
          </Text>
        </Pressable>
      ) : null}

      {/* Step 1: Stream Details */}
      {!useManualKeyFallback ? (
        <View style={styles.card}>
          <Text style={styles.sectionHeader}>1. Stream Details</Text>
          <TextInput
            style={styles.input}
            value={streamTitle}
            onChangeText={title => setStreamMeta({ title })}
            placeholder="Stream Title"
            placeholderTextColor="#64748B"
            editable={!isStreaming}
          />
          <TextInput
            style={[styles.input, styles.descInput]}
            value={streamDescription}
            onChangeText={description => setStreamMeta({ description })}
            placeholder="Description (optional)"
            placeholderTextColor="#64748B"
            multiline
            editable={!isStreaming}
          />
          <View style={styles.equalRow}>
            {PRIVACY_OPTIONS.map(opt => {
              const active = privacyStatus === opt;
              return (
                <Pressable
                  key={opt}
                  disabled={isStreaming}
                  onPress={() => setStreamMeta({ privacyStatus: opt })}
                  style={[styles.equalBtn, active && styles.pillActive]}>
                  <Text
                    style={[styles.pillText, active && styles.pillTextActive]}>
                    {opt.toUpperCase()}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={handlePickThumbnail}
              disabled={isStreaming}
              style={[styles.equalBtn, thumbnailBase64 ? styles.pillSuccess : null]}>
              <Text style={styles.pillText}>
                {thumbnailBase64 ? 'Thumb ✓' : '+ Thumb'}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Step 2: Video, Aspect & Framing */}
      <View style={styles.card}>
        <Text style={styles.sectionHeader}>2. Source & Video</Text>

        <View style={styles.equalRow}>
          {(['screen', 'camera'] as SourceMode[]).map(mode => {
            const active = profile.sourceMode === mode;
            return (
              <Pressable
                key={mode}
                disabled={isStreaming}
                onPress={() => handleSourceChange(mode)}
                style={[styles.equalBtn, active && styles.pillActive]}>
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {mode === 'screen' ? 'Game / Screen' : 'Camera'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.equalRow}>
          {ASPECT_OPTIONS.map(opt => {
            const active = (profile.aspectRatio || '16:9') === opt.value;
            return (
              <Pressable
                key={opt.value}
                disabled={isStreaming}
                onPress={() => handleAspectChange(opt.value)}
                style={[styles.equalBtn, active && styles.pillActive]}>
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable onPress={onOpenPreview} style={styles.previewBtn}>
          <Text style={styles.previewBtnText}>
            Preview & Adjust Screen Crop ({profile.aspectRatio || '16:9'} •{' '}
            {(profile.zoom ?? 1.0).toFixed(1)}x) →
          </Text>
        </Pressable>

        <View style={styles.pillWrapRow}>
          {RESOLUTION_OPTIONS.map(res => {
            const active = profile.resolution === res;
            return (
              <Pressable
                key={res}
                disabled={isStreaming}
                onPress={() => handlePresetChange(res)}
                style={[styles.wrapBtn, active && styles.pillActive]}>
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {RESOLUTION_PRESETS[res].label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {profile.sourceMode === 'screen' ? (
          <>
            <Text style={styles.subGroupTitle}>Game & Mic Audio</Text>
            <View style={styles.equalRow}>
              {AUDIO_OPTIONS.map(opt => {
                const active = (profile.audioMode || 'game_and_mic') === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    disabled={isStreaming}
                    onPress={() => handleAudioChange(opt.value)}
                    style={[styles.equalBtn, active && styles.pillActive]}>
                    <Text
                      style={[
                        styles.pillText,
                        active && styles.pillTextActive,
                      ]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}
      </View>

      <Pressable
        onPress={handleStartStop}
        disabled={isProvisioning}
        style={[
          styles.goLiveBtn,
          isStreaming ? styles.stopBtn : styles.startBtn,
          isProvisioning && styles.muted,
        ]}>
        <Text style={styles.goLiveText}>
          {isProvisioning
            ? 'Starting Broadcast...'
            : isStreaming
              ? 'Stop Stream'
              : useManualKeyFallback
                ? 'Start Manual RTMPS'
                : 'Go Live on YouTube'}
        </Text>
      </Pressable>

      {isStreaming && profile.sourceMode === 'camera' ? (
        <Pressable
          onPress={() => StreamBridge.switchCamera()}
          style={styles.secondaryBtn}>
          <Text style={styles.secondaryBtnText}>Flip Camera</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07090F' },
  content: { padding: 14, paddingBottom: 32 },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  liveCard: {
    backgroundColor: '#111622',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  channelWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotIdle: { backgroundColor: '#64748B' },
  dotWarn: { backgroundColor: '#F59E0B' },
  dotLive: { backgroundColor: '#EF4444' },
  channelTitle: { color: '#F8FAFC', fontWeight: '700', fontSize: 14 },
  channelSub: { color: '#94A3B8', fontSize: 11, marginTop: 2 },
  linkText: { color: '#60A5FA', fontWeight: '700', fontSize: 12 },
  muted: { opacity: 0.45 },
  watchBox: {
    backgroundColor: '#064E3B',
    borderColor: '#10B981',
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    marginBottom: 12,
  },
  watchTitle: { color: '#6EE7B7', fontWeight: '700', fontSize: 12 },
  watchUrl: { color: '#ECFDF5', fontSize: 12, marginTop: 2 },
  errorBanner: {
    backgroundColor: '#450A0A',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  errorBannerText: { color: '#FCA5A5', fontSize: 12 },
  overlayPromptBtn: {
    backgroundColor: '#1E1B4B',
    borderColor: '#6366F1',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
    alignItems: 'center',
  },
  overlayPromptText: { color: '#C7D2FE', fontSize: 12, fontWeight: '700' },
  card: {
    backgroundColor: '#111622',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  sectionHeader: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 10,
  },
  subGroupTitle: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: 4,
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#080B12',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 10,
    color: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 8,
  },
  descInput: { minHeight: 50, textAlignVertical: 'top' },
  equalRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  equalBtn: {
    flex: 1,
    backgroundColor: '#0B0F19',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 9,
    paddingVertical: 10,
    alignItems: 'center',
  },
  pillWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  wrapBtn: {
    width: '31%',
    backgroundColor: '#0B0F19',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 9,
    paddingVertical: 10,
    alignItems: 'center',
  },
  pillActive: { borderColor: '#3B82F6', backgroundColor: '#172554' },
  pillSuccess: { borderColor: '#10B981', backgroundColor: '#064E3B' },
  pillText: { color: '#CBD5E1', fontWeight: '700', fontSize: 12 },
  pillTextActive: { color: '#60A5FA' },
  previewBtn: {
    backgroundColor: '#0F172A',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginBottom: 10,
  },
  previewBtnText: { color: '#93C5FD', fontWeight: '700', fontSize: 13 },
  goLiveBtn: {
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 2,
  },
  startBtn: { backgroundColor: '#2563EB' },
  stopBtn: { backgroundColor: '#DC2626' },
  goLiveText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  secondaryBtn: {
    marginTop: 10,
    backgroundColor: '#111622',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontWeight: '600', fontSize: 14 },
});
