import React, { useState } from 'react';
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
}

const PRIVACY_OPTIONS: PrivacyStatus[] = ['unlisted', 'public', 'private'];
const RESOLUTION_OPTIONS: ResolutionPreset[] = ['720p30', '1080p30', '1080p60'];
const ASPECT_OPTIONS: { value: AspectRatio; label: string }[] = [
  { value: '16:9', label: '16:9 Landscape' },
  { value: '9:16', label: '9:16 Shorts (Vertical)' },
];

function formatDuration(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return [hrs, mins, secs].map(v => String(v).padStart(2, '0')).join(':');
}

export function LiveStudioScreen({ onOpenSlots }: LiveStudioScreenProps) {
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
  const telemetryRing = useStreamStore(s => s.telemetryRing);

  const saveSlotProfile = useStreamStore(s => s.saveSlotProfile);
  const setSessionState = useStreamStore(s => s.setSessionState);
  const setStreamMeta = useStreamStore(s => s.setStreamMeta);
  const setThumbnail = useStreamStore(s => s.setThumbnail);
  const setActiveBroadcast = useStreamStore(s => s.setActiveBroadcast);

  const [localError, setLocalError] = useState<string | null>(null);
  const [isProvisioning, setIsProvisioning] = useState(false);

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
        `Missing required Android permissions: ${perm.missing.join(', ')}`,
      );
      return;
    }

    if (useManualKeyFallback) {
      const urlErr = validateIngestUrl(profile.ingestUrl);
      const keyErr = validateStreamKey(profile.streamKey);
      if (urlErr || keyErr) {
        setLocalError(urlErr || keyErr || 'Configure manual key in Account & Slots.');
        return;
      }
      try {
        setSessionState('connecting', { errorMessage: null });
        await StreamBridge.startStream(profile);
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
      setLocalError('Sign in first under Account & Slots.');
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

      await StreamBridge.startStream({
        ...profile,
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

  const handleSwitchCamera = async () => {
    await StreamBridge.switchCamera();
  };

  const presetMeta = RESOLUTION_PRESETS[profile.resolution];
  const maxRingBitrate = Math.max(
    profile.bitrateKbps,
    ...telemetryRing.map(t => t.bitrateKbps),
    1000,
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <View style={styles.slotBanner}>
        <View>
          <Text style={styles.slotBannerTitle}>
            {profile.label} •{' '}
            {useManualKeyFallback
              ? 'Manual Key Mode'
              : youtubeChannels[activeSlotId] || 'YouTube Not Connected'}
          </Text>
          <Text style={styles.slotBannerSub}>
            {profile.aspectRatio === '9:16' ? 'Shorts 9:16' : 'Landscape 16:9'} •{' '}
            {profile.resolution} ({profile.bitrateKbps} kbps)
          </Text>
        </View>
        <Pressable onPress={onOpenSlots} disabled={isStreaming}>
          <Text style={[styles.changeSlotText, isStreaming && styles.muted]}>
            Account & Slots
          </Text>
        </Pressable>
      </View>

      {!useManualKeyFallback ? (
        <View style={styles.metaCard}>
          <Text style={styles.fieldLabel}>Stream Title</Text>
          <TextInput
            style={styles.input}
            value={streamTitle}
            onChangeText={title => setStreamMeta({ title })}
            placeholder="My Live Broadcast"
            placeholderTextColor="#6B7280"
            editable={!isStreaming}
          />
          <Text style={styles.fieldLabel}>Description</Text>
          <TextInput
            style={[styles.input, styles.descInput]}
            value={streamDescription}
            onChangeText={description => setStreamMeta({ description })}
            placeholder="Optional stream description..."
            placeholderTextColor="#6B7280"
            multiline
            editable={!isStreaming}
          />
          <Text style={styles.fieldLabel}>Privacy</Text>
          <View style={styles.toggleRow}>
            {PRIVACY_OPTIONS.map(opt => {
              const active = privacyStatus === opt;
              return (
                <Pressable
                  key={opt}
                  disabled={isStreaming}
                  onPress={() => setStreamMeta({ privacyStatus: opt })}
                  style={[
                    styles.toggleBtn,
                    active && styles.toggleBtnActive,
                    isStreaming && styles.muted,
                  ]}>
                  <Text
                    style={[
                      styles.toggleBtnText,
                      active && styles.toggleBtnTextActive,
                    ]}>
                    {opt.toUpperCase()}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>Thumbnail (Optional)</Text>
          <View style={styles.thumbRow}>
            <Pressable
              onPress={handlePickThumbnail}
              disabled={isStreaming}
              style={[styles.thumbBtn, isStreaming && styles.muted]}>
              <Text style={styles.thumbBtnText}>
                {thumbnailBase64 ? 'Thumbnail Ready ✓ (Change)' : 'Pick Thumbnail Image'}
              </Text>
            </Pressable>
            {thumbnailBase64 ? (
              <Pressable
                onPress={() => setThumbnail(null, null)}
                disabled={isStreaming}
                style={styles.clearThumbBtn}>
                <Text style={styles.clearThumbText}>Clear</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {activeWatchUrl ? (
        <Pressable
          onPress={() => Linking.openURL(activeWatchUrl)}
          style={styles.watchBox}>
          <Text style={styles.watchTitle}>YouTube Watch URL (Tap to Open)</Text>
          <Text style={styles.watchUrl}>{activeWatchUrl}</Text>
        </Pressable>
      ) : null}

      <View style={styles.statusCard}>
        <View style={styles.statusTopRow}>
          <View
            style={[
              styles.badge,
              sessionState === 'live'
                ? styles.badgeLive
                : sessionState === 'reconnecting' || sessionState === 'connecting'
                  ? styles.badgeWarn
                  : sessionState === 'error'
                    ? styles.badgeErr
                    : styles.badgeIdle,
            ]}>
            <Text style={styles.badgeText}>
              {sessionState === 'reconnecting'
                ? `RECONNECTING (${reconnectAttempt}/4)`
                : sessionState.toUpperCase()}
            </Text>
          </View>
          <Text style={styles.timerText}>{formatDuration(elapsedSeconds)}</Text>
        </View>

        <View style={styles.metricsRow}>
          <View style={styles.metricBox}>
            <Text style={styles.metricValue}>{currentBitrateKbps}</Text>
            <Text style={styles.metricLabel}>kbps</Text>
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricValue}>{currentFps}</Text>
            <Text style={styles.metricLabel}>fps</Text>
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricValue}>{droppedFrames}</Text>
            <Text style={styles.metricLabel}>dropped</Text>
          </View>
        </View>

        <Text style={styles.ringLabel}>Last 30s Bitrate Ring Buffer</Text>
        <View style={styles.ringBarRow}>
          {Array.from({ length: 30 }).map((_, idx) => {
            const sample = telemetryRing[idx];
            const heightPct = sample
              ? Math.max(10, Math.round((sample.bitrateKbps / maxRingBitrate) * 100))
              : 6;
            return (
              <View
                key={idx}
                style={[
                  styles.ringBar,
                  sample ? styles.ringBarActive : styles.ringBarEmpty,
                  { height: `${heightPct}%` },
                ]}
              />
            );
          })}
        </View>
      </View>

      {(localError || lastError) && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{localError || lastError}</Text>
        </View>
      )}

      <Text style={styles.sectionLabel}>Aspect Ratio (Landscape / Shorts)</Text>
      <View style={styles.toggleRow}>
        {ASPECT_OPTIONS.map(opt => {
          const active = (profile.aspectRatio || '16:9') === opt.value;
          return (
            <Pressable
              key={opt.value}
              disabled={isStreaming}
              onPress={() => handleAspectChange(opt.value)}
              style={[
                styles.toggleBtn,
                active && styles.toggleBtnActive,
                isStreaming && styles.muted,
              ]}>
              <Text
                style={[
                  styles.toggleBtnText,
                  active && styles.toggleBtnTextActive,
                ]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.sectionLabel}>Capture Source</Text>
      <View style={styles.toggleRow}>
        {(['camera', 'screen'] as SourceMode[]).map(mode => {
          const active = profile.sourceMode === mode;
          return (
            <Pressable
              key={mode}
              disabled={isStreaming}
              onPress={() => handleSourceChange(mode)}
              style={[
                styles.toggleBtn,
                active && styles.toggleBtnActive,
                isStreaming && styles.muted,
              ]}>
              <Text
                style={[
                  styles.toggleBtnText,
                  active && styles.toggleBtnTextActive,
                ]}>
                {mode === 'camera' ? 'Camera + Mic' : 'Screen Capture + Mic'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.sectionLabel}>Resolution Cap (1080p60 Max)</Text>
      <View style={styles.toggleRow}>
        {RESOLUTION_OPTIONS.map(res => {
          const active = profile.resolution === res;
          return (
            <Pressable
              key={res}
              disabled={isStreaming}
              onPress={() => handlePresetChange(res)}
              style={[
                styles.toggleBtn,
                active && styles.toggleBtnActive,
                isStreaming && styles.muted,
              ]}>
              <Text
                style={[
                  styles.toggleBtnText,
                  active && styles.toggleBtnTextActive,
                ]}>
                {res}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {presetMeta.warning ? (
        <View style={styles.thermalWarning}>
          <Text style={styles.thermalWarningText}>{presetMeta.warning}</Text>
        </View>
      ) : null}

      <Pressable
        onPress={handleStartStop}
        disabled={isProvisioning}
        style={[
          styles.mainActionBtn,
          isStreaming ? styles.stopBtn : styles.startBtn,
          isProvisioning && styles.muted,
        ]}>
        <Text style={styles.mainActionText}>
          {isProvisioning
            ? 'Creating YouTube Broadcast...'
            : isStreaming
              ? 'Stop Stream'
              : useManualKeyFallback
                ? 'Start Manual RTMPS'
                : 'Go Live on YouTube'}
        </Text>
      </Pressable>

      {isStreaming && profile.sourceMode === 'camera' ? (
        <Pressable onPress={handleSwitchCamera} style={styles.secondaryBtn}>
          <Text style={styles.secondaryBtnText}>Switch Front / Back Camera</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0F17' },
  content: { padding: 16, paddingBottom: 36 },
  slotBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#151B26',
    borderColor: '#263042',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  slotBannerTitle: { color: '#F9FAFB', fontWeight: '700', fontSize: 14 },
  slotBannerSub: { color: '#9CA3AF', fontSize: 12, marginTop: 2 },
  changeSlotText: { color: '#60A5FA', fontWeight: '700', fontSize: 13 },
  muted: { opacity: 0.45 },
  metaCard: {
    backgroundColor: '#151B26',
    borderColor: '#263042',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  fieldLabel: {
    color: '#D1D5DB',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 5,
    marginTop: 6,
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
  descInput: { minHeight: 56, textAlignVertical: 'top' },
  thumbRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  thumbBtn: {
    flex: 1,
    backgroundColor: '#182438',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  thumbBtnText: { color: '#93C5FD', fontWeight: '600', fontSize: 13 },
  clearThumbBtn: {
    backgroundColor: '#3B181E',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  clearThumbText: { color: '#FCA5A5', fontWeight: '700', fontSize: 12 },
  watchBox: {
    backgroundColor: '#0E291B',
    borderColor: '#10B981',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  watchTitle: { color: '#6EE7B7', fontWeight: '700', fontSize: 12 },
  watchUrl: { color: '#D1FAE5', fontSize: 12, marginTop: 4 },
  statusCard: {
    backgroundColor: '#151B26',
    borderColor: '#263042',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  statusTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  badgeIdle: { backgroundColor: '#374151' },
  badgeWarn: { backgroundColor: '#B45309' },
  badgeLive: { backgroundColor: '#DC2626' },
  badgeErr: { backgroundColor: '#991B1B' },
  badgeText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  timerText: {
    color: '#F9FAFB',
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metricsRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  metricBox: {
    flex: 1,
    backgroundColor: '#0E131C',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  metricValue: { color: '#F9FAFB', fontSize: 18, fontWeight: '700' },
  metricLabel: { color: '#9CA3AF', fontSize: 11, marginTop: 2 },
  ringLabel: { color: '#9CA3AF', fontSize: 11, marginBottom: 6 },
  ringBarRow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    backgroundColor: '#0E131C',
    borderRadius: 6,
    padding: 4,
  },
  ringBar: { flex: 1, borderRadius: 2 },
  ringBarActive: { backgroundColor: '#3B82F6' },
  ringBarEmpty: { backgroundColor: '#1F2937' },
  errorBanner: {
    backgroundColor: '#3B181E',
    borderColor: '#EF4444',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 14,
  },
  errorBannerText: { color: '#FCA5A5', fontSize: 12 },
  sectionLabel: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  toggleRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  toggleBtn: {
    flex: 1,
    backgroundColor: '#151B26',
    borderColor: '#263042',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  toggleBtnActive: { borderColor: '#3B82F6', backgroundColor: '#182438' },
  toggleBtnText: { color: '#D1D5DB', fontWeight: '600', fontSize: 12 },
  toggleBtnTextActive: { color: '#60A5FA' },
  thermalWarning: {
    backgroundColor: '#271D0B',
    borderColor: '#D97706',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 14,
  },
  thermalWarningText: { color: '#FCD34D', fontSize: 12, lineHeight: 17 },
  mainActionBtn: {
    borderRadius: 10,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  startBtn: { backgroundColor: '#2563EB' },
  stopBtn: { backgroundColor: '#DC2626' },
  mainActionText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  secondaryBtn: {
    marginTop: 10,
    backgroundColor: '#151B26',
    borderColor: '#374151',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E5E7EB', fontWeight: '600', fontSize: 14 },
});
