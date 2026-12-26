export type SlotId = 'slot1' | 'slot2' | 'slot3';

export type SourceMode = 'camera' | 'screen';

export type ResolutionPreset = '720p30' | '1080p30' | '1080p60';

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
