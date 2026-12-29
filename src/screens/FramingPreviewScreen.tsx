import React, { useRef, useState } from 'react';
import {
  Image,
  PanResponder,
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

const DEFAULT_TOP_BANNER = require('../assets/shorts_top_banner.png');
const DEFAULT_BOTTOM_BANNER = require('../assets/shorts_bottom_banner.png');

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
  const [topBanner, setTopBanner] = useState<string | null>(
    profile.topBannerBase64 ?? null,
  );
  const [bottomBanner, setBottomBanner] = useState<string | null>(
    profile.bottomBannerBase64 ?? null,
  );

  const isShorts = aspectRatio === '9:16';

  const viewportWidth = isShorts ? 200 : 320;
  const viewportHeight = isShorts ? 356 : 180;
  const bannerHeight = isShorts ? Math.round(viewportHeight * 0.22) : 0;
  const gameAreaHeight = viewportHeight - bannerHeight * 2;

  // Match native RtmpEncoderEngine.kt crop math: 46% / zoom in 9:16 Shorts
  const visiblePct = isShorts
    ? Math.min(100, Math.max(18, Math.round(46 / zoom)))
    : Math.min(100, Math.max(20, Math.round(100 / zoom)));

  const scaledWidth = isShorts
    ? viewportWidth * (100 / visiblePct)
    : viewportWidth * Math.max(1, zoom);
  const scaledHeight = scaledWidth * (9 / 16);

  const maxOffsetX = Math.max(0, scaledWidth - viewportWidth);
  const maxOffsetY = Math.max(0, scaledHeight - gameAreaHeight);

  const offsetX = -(maxOffsetX * (panX / 100));
  const offsetY =
    scaledHeight <= gameAreaHeight
      ? (gameAreaHeight - scaledHeight) / 2
      : -(maxOffsetY * (panY / 100));

  const dragStartRef = useRef({ x: panX, y: panY });
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        dragStartRef.current = { x: panX, y: panY };
      },
      onPanResponderMove: (_evt, gesture) => {
        const nextX = Math.min(
          100,
          Math.max(0, Math.round(dragStartRef.current.x - gesture.dx * 0.4)),
        );
        const nextY = Math.min(
          100,
          Math.max(0, Math.round(dragStartRef.current.y - gesture.dy * 0.4)),
        );
        setPanX(nextX);
        setPanY(nextY);
      },
      onPanResponderRelease: (_evt, gesture) => {
        const nextX = Math.min(
          100,
          Math.max(0, Math.round(dragStartRef.current.x - gesture.dx * 0.4)),
        );
        const nextY = Math.min(
          100,
          Math.max(0, Math.round(dragStartRef.current.y - gesture.dy * 0.4)),
        );
        if (isStreaming) {
          StreamBridge.updateCropZoom(zoom, nextX, nextY).catch(() => {});
        }
      },
    }),
  ).current;

  const adjustZoom = (delta: number) => {
    const next = Math.min(2.5, Math.max(0.5, Number((zoom + delta).toFixed(1))));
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

  const pickBanner = async (which: 'top' | 'bottom') => {
    if (isStreaming) return;
    try {
      const picked = await StreamBridge.pickImageBase64();
      if (picked?.base64) {
        if (which === 'top') {
          setTopBanner(picked.base64);
        } else {
          setBottomBanner(picked.base64);
        }
      }
    } catch {
      // Ignore cancelled pick
    }
  };

  const handleSaveAndBack = async () => {
    await saveSlotProfile({
      ...profile,
      aspectRatio: isStreaming ? profile.aspectRatio : aspectRatio,
      zoom,
      panX,
      panY,
      topBannerBase64: topBanner,
      bottomBannerBase64: bottomBanner,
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
            Drag with finger or use Zoom to set visible area
          </Text>
        </View>
        <Pressable onPress={handleReset} style={styles.resetBtn}>
          <Text style={styles.resetText}>Reset</Text>
        </Pressable>
      </View>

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

      <View style={styles.previewStage}>
        <View
          style={[
            styles.viewport,
            { width: viewportWidth, height: viewportHeight },
          ]}>
          {isShorts ? (
            <Image
              source={
                topBanner
                  ? { uri: `data:image/jpeg;base64,${topBanner}` }
                  : DEFAULT_TOP_BANNER
              }
              style={{ width: viewportWidth, height: bannerHeight }}
              resizeMode="cover"
            />
          ) : null}

          <View
            {...panResponder.panHandlers}
            style={[
              styles.gameWindow,
              { width: viewportWidth, height: gameAreaHeight },
            ]}>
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
              <View style={styles.minimap}>
                <Text style={styles.hudTiny}>MAP</Text>
              </View>
              <View style={styles.killFeed}>
                <Text style={styles.hudTiny}>KILL FEED</Text>
              </View>
              <View style={styles.centerZone}>
                <View style={styles.crosshair} />
                <Text style={styles.centerLabel}>GAMEPLAY</Text>
              </View>
              <View style={styles.healthBar}>
                <Text style={styles.hudTiny}>HP 100%  |  AMMO 30/120</Text>
              </View>
            </View>
          </View>

          {isShorts ? (
            <Image
              source={
                bottomBanner
                  ? { uri: `data:image/jpeg;base64,${bottomBanner}` }
                  : DEFAULT_BOTTOM_BANNER
              }
              style={{ width: viewportWidth, height: bannerHeight }}
              resizeMode="cover"
            />
          ) : null}

          <View pointerEvents="none" style={styles.frameBadge}>
            <Text style={styles.frameBadgeText}>
              {aspectRatio} • {visiblePct}% width ({zoom.toFixed(1)}x)
            </Text>
          </View>
        </View>
        <Text style={styles.previewHint}>
          Showing ~{visiblePct}% of your screen width. Drag inside box to move.
        </Text>
      </View>

      {isShorts ? (
        <View style={styles.controlsCard}>
          <Text style={styles.groupLabel}>Shorts Top & Bottom Banners</Text>
          <View style={styles.controlRow}>
            <Pressable
              onPress={() => pickBanner('top')}
              disabled={isStreaming}
              style={[styles.ctrlBtn, isStreaming && styles.muted]}>
              <Text style={styles.ctrlBtnText}>
                {topBanner ? 'Top Banner ✓' : 'Change Top Banner'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => pickBanner('bottom')}
              disabled={isStreaming}
              style={[styles.ctrlBtn, isStreaming && styles.muted]}>
              <Text style={styles.ctrlBtnText}>
                {bottomBanner ? 'Bottom Banner ✓' : 'Change Bottom Banner'}
              </Text>
            </Pressable>
          </View>
          {(topBanner || bottomBanner) && !isStreaming ? (
            <Pressable
              onPress={() => {
                setTopBanner(null);
                setBottomBanner(null);
              }}
              style={styles.resetBannersBtn}>
              <Text style={styles.resetText}>Restore Default Banners</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.controlsCard}>
        <Text style={styles.groupLabel}>
          Zoom ({zoom.toFixed(1)}x • {visiblePct}% visible)
        </Text>
        <View style={styles.controlRow}>
          <Pressable onPress={() => adjustZoom(-0.1)} style={styles.ctrlBtn}>
            <Text style={styles.ctrlBtnText}>− Wider View</Text>
          </Pressable>
          <Pressable onPress={() => adjustZoom(0.1)} style={styles.ctrlBtn}>
            <Text style={styles.ctrlBtnText}>+ Zoom In</Text>
          </Pressable>
        </View>

        <Text style={styles.groupLabel}>Fine Move (Pan)</Text>
        <View style={styles.panGrid}>
          <Pressable onPress={() => adjustPan(-10, 0)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>◀ Left</Text>
          </Pressable>
          <Pressable onPress={() => adjustPan(0, -10)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>▲ Up</Text>
          </Pressable>
          <Pressable onPress={() => adjustPan(0, 10)} style={styles.panBtn}>
            <Text style={styles.ctrlBtnText}>▼ Down</Text>
          </Pressable>
          <Pressable onPress={() => adjustPan(10, 0)} style={styles.panBtn}>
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
  aspectRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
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
    padding: 14,
    marginBottom: 14,
  },
  viewport: {
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#3B82F6',
    borderRadius: 10,
    backgroundColor: '#020617',
    position: 'relative',
  },
  gameWindow: {
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#000000',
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
    top: 8,
    left: 8,
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderColor: '#38BDF8',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  killFeed: {
    position: 'absolute',
    top: 8,
    right: 8,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderColor: '#F59E0B',
    borderWidth: 1,
  },
  centerZone: { alignItems: 'center', justifyContent: 'center' },
  crosshair: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#EF4444',
    marginBottom: 4,
  },
  centerLabel: {
    color: '#F8FAFC',
    fontWeight: '800',
    fontSize: 9,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  healthBar: {
    position: 'absolute',
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderColor: '#22C55E',
    borderWidth: 1,
  },
  hudTiny: { color: '#E2E8F0', fontSize: 8, fontWeight: '700' },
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
    marginTop: 8,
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
  controlRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  ctrlBtn: {
    flex: 1,
    backgroundColor: '#0B0F19',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  ctrlBtnText: { color: '#F8FAFC', fontWeight: '700', fontSize: 12 },
  resetBannersBtn: { alignItems: 'center', paddingVertical: 4 },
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
