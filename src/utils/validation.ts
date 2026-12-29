import { ResolutionPreset, SlotId, StreamProfile } from '../types/stream';

export const DEFAULT_YOUTUBE_RTMPS_URL = 'rtmps://a.rtmps.youtube.com/live2';

export const RESOLUTION_PRESETS: Record<
  ResolutionPreset,
  {
    label: string;
    width: number;
    height: number;
    fps: number;
    bitrateKbps: number;
    warning?: string;
  }
> = {
  '720p30': {
    label: '720p30 (4M)',
    width: 1280,
    height: 720,
    fps: 30,
    bitrateKbps: 4000,
  },
  '720p60': {
    label: '720p60 (6M)',
    width: 1280,
    height: 720,
    fps: 60,
    bitrateKbps: 6000,
  },
  '1080p30': {
    label: '1080p30 (6M)',
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateKbps: 6000,
  },
  '1080p60': {
    label: '1080p60 (8.5M)',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateKbps: 8500,
  },
  '1080p60_10m': {
    label: '1080p60 (10M)',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateKbps: 10000,
    warning: 'High 10 Mbps CBR — requires strong Wi-Fi/5G uplink.',
  },
  '1080p60_12m': {
    label: '1080p60 (12M)',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateKbps: 12000,
    warning: 'Max 12 Mbps CBR — requires fiber Wi-Fi / strong 5G uplink.',
  },
};

export function createDefaultProfile(id: SlotId): StreamProfile {
  const num = id.replace(/^slot/i, '') || '1';
  return {
    id,
    label: `Slot ${num}`,
    ingestUrl: DEFAULT_YOUTUBE_RTMPS_URL,
    streamKey: '',
    resolution: '1080p60',
    fps: 60,
    bitrateKbps: 8500,
    sourceMode: 'screen',
    aspectRatio: '16:9',
    audioMode: 'game_and_mic',
    zoom: 1.0,
    panX: 50,
    panY: 50,
  };
}

export function validateIngestUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) {
    return 'Ingest URL is required.';
  }
  if (!trimmed.startsWith('rtmps://')) {
    return 'Ingest URL must use TLS (rtmps://). Plain rtmp:// is blocked.';
  }
  const withoutScheme = trimmed.slice('rtmps://'.length);
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx <= 0 || slashIdx === withoutScheme.length - 1) {
    return 'Ingest URL must include host and application path (e.g. rtmps://a.rtmps.youtube.com/live2).';
  }
  if (/\s/.test(trimmed)) {
    return 'Ingest URL cannot contain whitespace.';
  }
  return null;
}

export function validateStreamKey(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) {
    return 'Stream key is required.';
  }
  if (/\s/.test(trimmed)) {
    return 'Stream key cannot contain spaces.';
  }
  if (trimmed.length < 4) {
    return 'Stream key is too short.';
  }
  return null;
}

export function maskStreamKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) {
    return 'Not set';
  }
  if (trimmed.length <= 4) {
    return '••••';
  }
  return `••••-••••-${trimmed.slice(-4)}`;
}
