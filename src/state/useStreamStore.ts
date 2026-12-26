import { create } from 'zustand';
import {
  AppConfig,
  PrivacyStatus,
  SessionState,
  SlotId,
  StreamProfile,
  TelemetrySample,
} from '../types/stream';
import { fetchAuthStatus } from '../services/backendApi';
import {
  DEFAULT_APP_CONFIG,
  getSupabaseClient,
  loadAppConfig,
  saveAppConfig,
} from '../services/supabase';
import { deleteProfile, loadProfiles, saveProfile } from '../storage/vault';
import { createDefaultProfile } from '../utils/validation';

const RING_BUFFER_MAX_SAMPLES = 30;

interface StreamStoreState {
  profiles: Record<SlotId, StreamProfile>;
  activeSlotId: SlotId;
  isVaultLoaded: boolean;

  appConfig: AppConfig;
  userEmail: string | null;
  accessToken: string | null;
  youtubeChannels: Record<SlotId, string | null>;
  useManualKeyFallback: boolean;

  streamTitle: string;
  streamDescription: string;
  privacyStatus: PrivacyStatus;
  activeBroadcastId: string | null;
  activeWatchUrl: string | null;

  sessionState: SessionState;
  elapsedSeconds: number;
  telemetryRing: TelemetrySample[];
  currentBitrateKbps: number;
  droppedFrames: number;
  currentFps: number;
  reconnectAttempt: number;
  lastError: string | null;

  hydrateVault: () => Promise<void>;
  updateAppConfig: (config: AppConfig) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshYouTubeStatus: () => Promise<void>;
  setUseManualKeyFallback: (enabled: boolean) => void;
  setStreamMeta: (meta: {
    title?: string;
    description?: string;
    privacyStatus?: PrivacyStatus;
  }) => void;
  setActiveBroadcast: (broadcastId: string | null, watchUrl: string | null) => void;

  setActiveSlot: (id: SlotId) => void;
  saveSlotProfile: (profile: StreamProfile) => Promise<void>;
  deleteSlotProfile: (id: SlotId) => Promise<void>;
  setSessionState: (
    state: SessionState,
    options?: { reconnectAttempt?: number; errorMessage?: string | null },
  ) => void;
  pushTelemetry: (sample: TelemetrySample) => void;
  tickElapsed: () => void;
  resetSession: () => void;
}

export const useStreamStore = create<StreamStoreState>((set, get) => ({
  profiles: {
    slot1: createDefaultProfile('slot1'),
    slot2: createDefaultProfile('slot2'),
    slot3: createDefaultProfile('slot3'),
  },
  activeSlotId: 'slot1',
  isVaultLoaded: false,

  appConfig: DEFAULT_APP_CONFIG,
  userEmail: null,
  accessToken: null,
  youtubeChannels: {
    slot1: null,
    slot2: null,
    slot3: null,
  },
  useManualKeyFallback: false,

  streamTitle: 'Live Stream',
  streamDescription: '',
  privacyStatus: 'unlisted',
  activeBroadcastId: null,
  activeWatchUrl: null,

  sessionState: 'idle',
  elapsedSeconds: 0,
  telemetryRing: [],
  currentBitrateKbps: 0,
  droppedFrames: 0,
  currentFps: 0,
  reconnectAttempt: 0,
  lastError: null,

  hydrateVault: async () => {
    const [loadedProfiles, loadedConfig] = await Promise.all([
      loadProfiles(),
      loadAppConfig(),
    ]);
    set({
      profiles: loadedProfiles,
      appConfig: loadedConfig,
      isVaultLoaded: true,
    });

    const client = getSupabaseClient(
      loadedConfig.supabaseUrl,
      loadedConfig.supabaseAnonKey,
    );
    if (client) {
      const { data } = await client.auth.getSession();
      if (data.session?.access_token) {
        set({
          accessToken: data.session.access_token,
          userEmail: data.session.user.email ?? null,
        });
        await get().refreshYouTubeStatus().catch(() => {});
      }
    }
  },

  updateAppConfig: async (config: AppConfig) => {
    const clean: AppConfig = {
      supabaseUrl: config.supabaseUrl.trim(),
      supabaseAnonKey: config.supabaseAnonKey.trim(),
      backendUrl: config.backendUrl.trim(),
    };
    await saveAppConfig(clean);
    set({ appConfig: clean });
  },

  signInWithEmail: async (email: string, password: string) => {
    const { appConfig } = get();
    const client = getSupabaseClient(
      appConfig.supabaseUrl,
      appConfig.supabaseAnonKey,
    );
    if (!client) {
      throw new Error('Configure Supabase URL and Anon Key first.');
    }
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session) {
      throw new Error(error?.message || 'Supabase sign-in failed.');
    }
    set({
      accessToken: data.session.access_token,
      userEmail: data.user.email ?? email.trim(),
    });
    await get().refreshYouTubeStatus().catch(() => {});
  },

  signOut: async () => {
    const { appConfig } = get();
    const client = getSupabaseClient(
      appConfig.supabaseUrl,
      appConfig.supabaseAnonKey,
    );
    if (client) {
      await client.auth.signOut();
    }
    set({
      accessToken: null,
      userEmail: null,
      youtubeChannels: { slot1: null, slot2: null, slot3: null },
    });
  },

  refreshYouTubeStatus: async () => {
    const { appConfig, accessToken } = get();
    if (!appConfig.backendUrl || !accessToken) return;
    const status = await fetchAuthStatus(appConfig.backendUrl, accessToken);
    const nextChannels: Record<SlotId, string | null> = {
      slot1: null,
      slot2: null,
      slot3: null,
    };
    for (const s of status.slots) {
      if (s.slot_label in nextChannels) {
        nextChannels[s.slot_label] = s.channel_title || 'Connected';
      }
    }
    set({ youtubeChannels: nextChannels });
  },

  setUseManualKeyFallback: (enabled: boolean) => {
    set({ useManualKeyFallback: enabled });
  },

  setStreamMeta: meta => {
    set(state => ({
      streamTitle: meta.title ?? state.streamTitle,
      streamDescription: meta.description ?? state.streamDescription,
      privacyStatus: meta.privacyStatus ?? state.privacyStatus,
    }));
  },

  setActiveBroadcast: (activeBroadcastId, activeWatchUrl) => {
    set({ activeBroadcastId, activeWatchUrl });
  },

  setActiveSlot: (id: SlotId) => {
    set({ activeSlotId: id });
  },

  saveSlotProfile: async (profile: StreamProfile) => {
    await saveProfile(profile);
    set(state => ({
      profiles: {
        ...state.profiles,
        [profile.id]: {
          ...profile,
          ingestUrl: profile.ingestUrl.trim(),
          streamKey: profile.streamKey.trim(),
        },
      },
    }));
  },

  deleteSlotProfile: async (id: SlotId) => {
    await deleteProfile(id);
    set(state => ({
      profiles: {
        ...state.profiles,
        [id]: createDefaultProfile(id),
      },
    }));
  },

  setSessionState: (sessionState, options) => {
    const prev = get().sessionState;
    set({
      sessionState,
      reconnectAttempt: options?.reconnectAttempt ?? 0,
      lastError:
        options?.errorMessage !== undefined
          ? options.errorMessage
          : sessionState === 'live'
            ? null
            : get().lastError,
      ...(sessionState === 'idle' && prev !== 'idle'
        ? {
            elapsedSeconds: 0,
            currentBitrateKbps: 0,
            currentFps: 0,
          }
        : {}),
    });
  },

  pushTelemetry: (sample: TelemetrySample) => {
    set(state => {
      const nextRing = [...state.telemetryRing, sample];
      if (nextRing.length > RING_BUFFER_MAX_SAMPLES) {
        nextRing.splice(0, nextRing.length - RING_BUFFER_MAX_SAMPLES);
      }
      return {
        telemetryRing: nextRing,
        currentBitrateKbps: sample.bitrateKbps,
        droppedFrames: sample.droppedFrames,
        currentFps: sample.fps,
      };
    });
  },

  tickElapsed: () => {
    set(state => {
      if (state.sessionState !== 'live' && state.sessionState !== 'reconnecting') {
        return state;
      }
      return { elapsedSeconds: state.elapsedSeconds + 1 };
    });
  },

  resetSession: () => {
    set({
      sessionState: 'idle',
      elapsedSeconds: 0,
      telemetryRing: [],
      currentBitrateKbps: 0,
      droppedFrames: 0,
      currentFps: 0,
      reconnectAttempt: 0,
      lastError: null,
      activeBroadcastId: null,
      activeWatchUrl: null,
    });
  },
}));
