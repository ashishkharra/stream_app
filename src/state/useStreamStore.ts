import { create } from 'zustand';
import {
  AppConfig,
  PrivacyStatus,
  SessionState,
  SlotId,
  StreamProfile,
  TelemetrySample,
} from '../types/stream';
import {
  autoSignupUser,
  deleteRemoteSlot,
  fetchAuthStatus,
} from '../services/backendApi';
import {
  DEFAULT_APP_CONFIG,
  getSupabaseClient,
  loadAppConfig,
  saveAppConfig,
} from '../services/supabase';
import {
  deleteProfile,
  loadProfiles,
  loadSlotOrder,
  saveProfile,
  saveSlotOrder,
} from '../storage/vault';
import { createDefaultProfile } from '../utils/validation';

const RING_BUFFER_MAX_SAMPLES = 30;

interface StreamStoreState {
  slotOrder: SlotId[];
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
  thumbnailBase64: string | null;
  thumbnailMimeType: string | null;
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
  addSlot: () => Promise<void>;
  removeSlot: (id: SlotId) => Promise<void>;
  setUseManualKeyFallback: (enabled: boolean) => void;
  setStreamMeta: (meta: {
    title?: string;
    description?: string;
    privacyStatus?: PrivacyStatus;
  }) => void;
  setThumbnail: (base64: string | null, mimeType: string | null) => void;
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
  slotOrder: ['slot1', 'slot2', 'slot3'],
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
  youtubeChannels: {},
  useManualKeyFallback: false,

  streamTitle: 'Live Stream',
  streamDescription: '',
  privacyStatus: 'unlisted',
  thumbnailBase64: null,
  thumbnailMimeType: null,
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
    const [order, loadedConfig] = await Promise.all([
      loadSlotOrder(),
      loadAppConfig(),
    ]);
    const loadedProfiles = await loadProfiles(order);
    const active = order.includes(get().activeSlotId)
      ? get().activeSlotId
      : order[0] || 'slot1';

    set({
      slotOrder: order,
      profiles: loadedProfiles,
      activeSlotId: active,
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
    const cleanEmail = email.trim().toLowerCase();
    const client = getSupabaseClient(
      appConfig.supabaseUrl,
      appConfig.supabaseAnonKey,
    );
    if (!client) {
      throw new Error('Supabase configuration is missing.');
    }

    // First try direct sign-in; if user doesn't exist yet, auto-create via backend
    let { data, error } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (error && appConfig.backendUrl) {
      await autoSignupUser(appConfig.backendUrl, cleanEmail, password);
      const retry = await client.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      data = retry.data;
      error = retry.error;
    }

    if (error || !data.session) {
      throw new Error(error?.message || 'Sign-in failed.');
    }

    set({
      accessToken: data.session.access_token,
      userEmail: data.user.email ?? cleanEmail,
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
      youtubeChannels: {},
    });
  },

  refreshYouTubeStatus: async () => {
    const { appConfig, accessToken, slotOrder, profiles } = get();
    if (!appConfig.backendUrl || !accessToken) return;
    const status = await fetchAuthStatus(appConfig.backendUrl, accessToken);
    const nextChannels: Record<SlotId, string | null> = {};
    const nextOrder = [...slotOrder];
    const nextProfiles = { ...profiles };

    for (const s of status.slots) {
      nextChannels[s.slot_label] = s.channel_title || 'Connected';
      if (!nextOrder.includes(s.slot_label)) {
        nextOrder.push(s.slot_label);
        nextProfiles[s.slot_label] = createDefaultProfile(s.slot_label);
      }
    }
    if (nextOrder.length !== slotOrder.length) {
      await saveSlotOrder(nextOrder);
    }
    set({
      youtubeChannels: nextChannels,
      slotOrder: nextOrder,
      profiles: nextProfiles,
    });
  },

  addSlot: async () => {
    const { slotOrder, profiles } = get();
    let idx = slotOrder.length + 1;
    while (slotOrder.includes(`slot${idx}`)) {
      idx += 1;
    }
    const newId = `slot${idx}`;
    const newOrder = [...slotOrder, newId];
    const newProfile = createDefaultProfile(newId);
    await saveSlotOrder(newOrder);
    await saveProfile(newProfile);
    set({
      slotOrder: newOrder,
      profiles: { ...profiles, [newId]: newProfile },
      activeSlotId: newId,
    });
  },

  removeSlot: async (id: SlotId) => {
    const { slotOrder, profiles, activeSlotId, appConfig, accessToken, youtubeChannels } =
      get();
    if (slotOrder.length <= 1) {
      throw new Error('At least one slot must remain.');
    }
    if (accessToken && appConfig.backendUrl && youtubeChannels[id]) {
      await deleteRemoteSlot(appConfig.backendUrl, accessToken, id).catch(() => {});
    }
    await deleteProfile(id);

    const nextOrder = slotOrder.filter(s => s !== id);
    await saveSlotOrder(nextOrder);
    const nextProfiles = { ...profiles };
    delete nextProfiles[id];
    const nextChannels = { ...youtubeChannels };
    delete nextChannels[id];

    set({
      slotOrder: nextOrder,
      profiles: nextProfiles,
      youtubeChannels: nextChannels,
      activeSlotId: activeSlotId === id ? nextOrder[0] : activeSlotId,
    });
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

  setThumbnail: (thumbnailBase64, thumbnailMimeType) => {
    set({ thumbnailBase64, thumbnailMimeType });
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
