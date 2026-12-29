export type SlotId = string;

export type SourceMode = 'camera' | 'screen';

export type ResolutionPreset =
  | '720p30'
  | '720p60'
  | '1080p30'
  | '1080p60'
  | '1080p60_10m'
  | '1080p60_12m';

export type AspectRatio = '16:9' | '9:16';

export type AudioMode = 'game_and_mic' | 'game_only' | 'mic_only';

export type PrivacyStatus = 'unlisted' | 'public' | 'private';

export type SessionState =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'error';

export interface StreamProfile {
  id: SlotId;
  label: string;
  ingestUrl: string;
  streamKey: string;
  resolution: ResolutionPreset;
  fps: number;
  bitrateKbps: number;
  sourceMode: SourceMode;
  aspectRatio: AspectRatio;
  audioMode: AudioMode;
  zoom: number;
  panX: number;
  panY: number;
  topBannerBase64?: string | null;
  bottomBannerBase64?: string | null;
}

export interface AppConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  backendUrl: string;
}

export interface YouTubeSlotConnection {
  slot_label: SlotId;
  channel_title: string | null;
  updated_at: string;
}

export interface TelemetrySample {
  timestamp: number;
  bitrateKbps: number;
  droppedFrames: number;
  fps: number;
}

export interface NativeStreamStateEvent {
  state: SessionState;
  reconnectAttempt?: number;
  errorMessage?: string;
}

export interface NativeTelemetryEvent {
  bitrateKbps: number;
  droppedFrames: number;
  fps: number;
}
