import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StreamBridge } from '../native/StreamBridge';
import { useStreamStore } from '../state/useStreamStore';
import { AspectRatio } from '../types/stream';
import { createDefaultProfile } from '../utils/validation';

interface FramingPreviewScreenProps {
  onDone: () => void;
}

export function FramingPreviewScreen({ onDone }: FramingPreviewScreenProps) {
  const profiles = useStreamStore(s => s.profiles);
  const activeSlotId = useStreamStore(s => s.activeSlotId);
  const sessionState = useStreamStore(s => s.sessionState);
  const saveSlotProfile = useStreamStore(s => s.saveSlotProfile);

  const profile = profiles[activeSlotId] || createDefaultProfile(activeSlotId);
  const isStreaming = sessionState !== 'idle' && sessionState !== 'error';

  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(
    profile.aspectRatio || '16:9',
  );
  const [zoom, setZoom] = useState<number>(profile.zoom ?? 1.0);
  const [panX, setPanX] = useState<number>(profile.panX ?? 50);
  const [panY, setPanY] = useState<number>(profile.panY ?? 50);

  const isShorts = aspectRatio === '9:16';

  // Preview viewport dimensions
  const viewportWidth = isShorts ? 190 : 320;
  const viewportHeight = isShorts ? 338 : 180;

  // Simulated 16:9 landscape game screen inside viewport
  // In 9:16 FILL mode, height matches viewportHeight so width = viewportHeight * (16/9)
  const baseSourceWidth = isShorts ? viewportHeight * (16 / 9) : viewportWidth;
  const baseSourceHeight = isShorts ? viewportHeight : viewportHeight;

  const scaledWidth = baseSourceWidth * zoom;
  const scaledHeight = baseSourceHeight * zoom;

  const maxOffsetX = Math.max(0, scaledWidth - viewportWidth);
  const maxOffsetY = Math.max(0, scaledHeight - viewportHeight);

  const offsetX = -(maxOffsetX * (panX / 100));
  const offsetY = -(maxOffsetY * (panY / 100));

  const adjustZoom = (delta: number) => {
    const next = Math.min(3.0, Math.max(1.0, Number((zoom + delta).toFixed(1))));
    setZoom(next);
    if (isStreaming) {
      StreamBridge.updateCropZoom(next, panX, panY).catch(() => {});
    }
  };

  const adjustPan = (dx: number, dy: number) => {
    const nextX = Math.min(100, Math.max(0, panX + dx));
    const nextY = Math.min(100, Math.max(0, panY + dy));
    setPanX(nextX);
    setPanY(nextY);
    if (isStreaming) {
      StreamBridge.updateCropZoom(zoom, nextX, nextY).catch(() => {});
    }
  };

  const handleReset = () => {
    setZoom(1.0);
    setPanX(50);
    setPanY(50);
    if (isStreaming) {
      StreamBridge.updateCropZoom(1.0, 50, 50).catch(() => {});
    }
  };

  const handleSaveAndBack = async () => {
    await saveSlotProfile({
      ...profile,
      aspectRatio: isStreaming ? profile.aspectRatio : aspectRatio,
      zoom,
      panX,
      panY,
    });
    if (isStreaming) {
      await StreamBridge.updateCropZoom(zoom, panX, panY).catch(() => {});
    }
    onDone();
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Screen Framing Preview</Text>
          <Text style={styles.subtitle}>
            Adjust how your landscape game fits in {aspectRatio}
          </Text>
        </View>
        <Pressable onPress={handleReset} style={styles.resetBtn}>
          <Text style={styles.resetText}>Reset</Text>
        </Pressable>
      </View>

      {/* Aspect Switcher */}
      <View style={styles.aspectRow}>
        {(['16:9', '9:16'] as AspectRatio[]).map(mode => {
          const active = aspectRatio === mode;
          return (
            <Pressable
              key={mode}
              disabled={isStreaming}
              onPress={() => setAspectRatio(mode)}
              style={[
                styles.aspectBtn,
                active && styles.aspectBtnActive,
                isStreaming && styles.muted,
              ]}>
              <Text
                style={[
                  styles.aspectText,
                  active && styles.aspectTextActive,
                ]}>
                {mode === '16:9' ? '16:9 Landscape' : '9:16 Shorts (Vertical)'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Visual Output Preview Box */}
      <View style={styles.previewStage}>
        <View
          style={[
            styles.viewport,
            { width: viewportWidth, height: viewportHeight },
          ]}>
          {/* Dummy Landscape Game Screen */}
          <View
            style={[
              styles.dummyGame,
              {
                width: scaledWidth,
                height: scaledHeight,
                transform: [{ translateX: offsetX }, { translateY: offsetY }],
              },
            ]}>
            <View style={styles.gameSky} />
            <View style={styles.gameGround} />
            {/* Minimap top-left */}
            <View style={styles.minimap}>
              <Text style={styles.hudTiny}>MAP</Text>
            </View>
            {/* Kill feed top-right */}
            <View style={styles.killFeed}>
              <Text style={styles.hudTiny}>KILL FEED</Text>
            </View>
            {/* Center Crosshair & Character Zone */}
            <View style={styles.centerZone}>
              <View style={styles.crosshair} />
              <Text style={styles.centerLabel}>GAMEPLAY / ACTION</Text>
            </View>
            {/* Bottom Health / Controls HUD */}
            <View style={styles.healthBar}>
              <Text style={styles.hudTiny}>HP 100%  |  AMMO 30/120</Text>
            </View>
          </View>

          {/* Safe Area Frame Overlay */}
          <View pointerEvents="none" style={styles.frameBadge}>
            <Text style={styles.frameBadgeText}>
              {aspectRatio} • {zoom.toFixed(1)}x
            </Text>
          </View>
        </View>
        <Text style={styles.previewHint}>
          YouTube viewers will see exactly what is inside this blue frame.
        </Text>
      </View>

      {/* Zoom & Pan Controls */}
      <View style={styles.controlsCard}>
        <Text style={styles.groupLabel}>Zoom ({zoom.toFixed(1)}x)</Text>
        <View style={styles.controlRow}>
          <Pressable onPress={() => adjustZoom(-0.2)} style={styles.ctrlBtn}>
            <Text style={styles.ctrlBtnText}>− Zoom Out</Text>
          </Pressable>
          <Pressable onPress={() => adjustZoom(0.2)} style={styles.ctrlBtn}>
            <Text style={styles.ctrlBtnText}>+ Zoom In</Text>
          </Pressable>
        </View>

        <Text style={styles.groupLabel}>Move Frame (Pan)</Text>
        <View style={styles.panGrid}>
          <Pressable onPress={() => adjustPan(-15, 0)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>◀ Left</Text>
          </Pressable>
          <Pressable onPress={() => adjustPan(0, -15)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>▲ Up</Text>
          </Pressable>
          <Pressable onPress={() => adjustPan(0, 15)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>▼ Down</Text>
          </Pressable>
          <Pressable onPress={() => adjustPan(15, 0)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>Right ▶</Text>
          </Pressable>
        </View>
      </View>

      <Pressable onPress={handleSaveAndBack} style={styles.saveBtn}>
        <Text style={styles.saveBtnText}>Apply Framing & Continue ✓</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07090F' },
  content: { padding: 16, paddingBottom: 32 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: { color: '#F8FAFC', fontSize: 18, fontWeight: '800' },
  subtitle: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  resetBtn: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  resetText: { color: '#60A5FA', fontWeight: '700', fontSize: 12 },
  aspectRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  aspectBtn: {
    flex: 1,
    backgroundColor: '#111622',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  aspectBtnActive: { borderColor: '#3B82F6', backgroundColor: '#172554' },
  aspectText: { color: '#CBD5E1', fontWeight: '700', fontSize: 13 },
  aspectTextActive: { color: '#60A5FA' },
  muted: { opacity: 0.45 },
  previewStage: {
    alignItems: 'center',
    backgroundColor: '#0B0F19',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  viewport: {
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#3B82F6',
    borderRadius: 10,
    backgroundColor: '#020617',
    position: 'relative',
  },
  dummyGame: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  gameSky: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '52%',
    backgroundColor: '#1E3A5F',
  },
  gameGround: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '48%',
    backgroundColor: '#14532D',
  },
  minimap: {
    position: 'absolute',
    top: 10,
    left: 10,
    width: 44,
    height: 44,
    borderRadius: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderColor: '#38BDF8',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  killFeed: {
    position: 'absolute',
    top: 10,
    right: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderColor: '#F59E0B',
    borderWidth: 1,
  },
  centerZone: { alignItems: 'center', justifyContent: 'center' },
  crosshair: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: '#EF4444',
    marginBottom: 4,
  },
  centerLabel: {
    color: '#F8FAFC',
    fontWeight: '800',
    fontSize: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  healthBar: {
    position: 'absolute',
    bottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderColor: '#22C55E',
    borderWidth: 1,
  },
  hudTiny: { color: '#E2E8F0', fontSize: 9, fontWeight: '700' },
  frameBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    backgroundColor: 'rgba(37, 99, 235, 0.9)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  frameBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  previewHint: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 10,
    textAlign: 'center',
  },
  controlsCard: {
    backgroundColor: '#111622',
    borderColor: '#1E293B',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  groupLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  controlRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  ctrlBtn: {
    flex: 1,
    backgroundColor: '#0B0F19',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  ctrlBtnText: { color: '#F8FAFC', fontWeight: '700', fontSize: 13 },
  panGrid: { flexDirection: 'row', gap: 8 },
  panBtn: {
    flex: 1,
    backgroundColor: '#0B0F19',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  saveBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  saveBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
