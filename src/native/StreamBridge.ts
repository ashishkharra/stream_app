import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import {
  NativeStreamStateEvent,
  NativeTelemetryEvent,
  StreamProfile,
} from '../types/stream';

interface NativeStreamBridgeSpec {
  startStream: (profile: {
    id: string;
    label: string;
    ingestUrl: string;
    streamKey: string;
    resolution: string;
    fps: number;
    bitrateKbps: number;
    sourceMode: string;
    aspectRatio: string;
    audioMode: string;
    zoom: number;
    panX: number;
    panY: number;
    topBannerBase64?: string;
    bottomBannerBase64?: string;
  }) => Promise<boolean>;
  stopStream: () => Promise<boolean>;
  getStats: () => Promise<{
    state: string;
    bitrateKbps: number;
    droppedFrames: number;
    fps: number;
    reconnectAttempt: number;
  }>;
  switchCamera: () => Promise<boolean>;
  updateCropZoom: (zoom: number, panX: number, panY: number) => Promise<boolean>;
  hasOverlayPermission: () => Promise<boolean>;
  requestOverlayPermission: () => Promise<boolean>;
  pickImageBase64: () => Promise<{
    base64: string;
    mimeType: string;
  } | null>;
}

const NativeStreamModule = NativeModules.StreamBridge as
  | NativeStreamBridgeSpec
  | undefined;

const emitter =
  Platform.OS === 'android' && NativeModules.StreamBridge
    ? new NativeEventEmitter(NativeModules.StreamBridge)
    : null;

export const StreamBridge = {
  isAvailable(): boolean {
    return Platform.OS === 'android' && Boolean(NativeStreamModule);
  },

  async startStream(profile: StreamProfile): Promise<boolean> {
    if (!NativeStreamModule) {
      throw new Error('StreamBridge native module is only available on Android.');
    }
    return NativeStreamModule.startStream({
      id: profile.id,
      label: profile.label,
      ingestUrl: profile.ingestUrl.trim(),
      streamKey: profile.streamKey.trim(),
      resolution: profile.resolution,
      fps: profile.fps,
      bitrateKbps: profile.bitrateKbps,
      sourceMode: profile.sourceMode,
      aspectRatio: profile.aspectRatio || '16:9',
      audioMode: profile.audioMode || 'game_and_mic',
      zoom: profile.zoom ?? 1.0,
      panX: profile.panX ?? 50,
      panY: profile.panY ?? 50,
      ...(profile.topBannerBase64
        ? { topBannerBase64: profile.topBannerBase64 }
        : {}),
      ...(profile.bottomBannerBase64
        ? { bottomBannerBase64: profile.bottomBannerBase64 }
        : {}),
    });
  },

  async stopStream(): Promise<boolean> {
    if (!NativeStreamModule) {
      return false;
    }
    return NativeStreamModule.stopStream();
  },

  async getStats() {
    if (!NativeStreamModule) {
      return {
        state: 'idle',
        bitrateKbps: 0,
        droppedFrames: 0,
        fps: 0,
        reconnectAttempt: 0,
      };
    }
    return NativeStreamModule.getStats();
  },

  async switchCamera(): Promise<boolean> {
    if (!NativeStreamModule) {
      return false;
    }
    return NativeStreamModule.switchCamera();
  },

  async updateCropZoom(
    zoom: number,
    panX: number,
    panY: number,
  ): Promise<boolean> {
    if (!NativeStreamModule?.updateCropZoom) {
      return false;
    }
    return NativeStreamModule.updateCropZoom(zoom, panX, panY);
  },

  async hasOverlayPermission(): Promise<boolean> {
    if (!NativeStreamModule?.hasOverlayPermission) {
      return true;
    }
    return NativeStreamModule.hasOverlayPermission();
  },

  async requestOverlayPermission(): Promise<boolean> {
    if (!NativeStreamModule?.requestOverlayPermission) {
      return false;
    }
    return NativeStreamModule.requestOverlayPermission();
  },

  async pickImageBase64(): Promise<{ base64: string; mimeType: string } | null> {
    if (!NativeStreamModule?.pickImageBase64) {
      throw new Error('Image picker is only available on Android.');
    }
    return NativeStreamModule.pickImageBase64();
  },

  subscribe(
    onStateChange: (event: NativeStreamStateEvent) => void,
    onTelemetry: (event: NativeTelemetryEvent) => void,
  ): () => void {
    if (!emitter) {
      return () => {};
    }
    const stateSub = emitter.addListener('onStateChange', event =>
      onStateChange(event as unknown as NativeStreamStateEvent),
    );
    const telemetrySub = emitter.addListener('onTelemetry', event =>
      onTelemetry(event as unknown as NativeTelemetryEvent),
    );
    return () => {
      stateSub.remove();
      telemetrySub.remove();
    };
  },
};
