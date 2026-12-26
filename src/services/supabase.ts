import 'react-native-url-polyfill/auto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as Keychain from 'react-native-keychain';
import { AppConfig } from '../types/stream';

const AUTH_STORAGE_SERVICE = 'com.rtmpspush.supabase.auth';
const CONFIG_STORAGE_SERVICE = 'com.rtmpspush.appconfig';

export const DEFAULT_APP_CONFIG: AppConfig = {
  supabaseUrl: 'https://jssygoopgebofwhhacqy.supabase.co',
  supabaseAnonKey: 'sb_publishable_x7qte08OlVLFiueyxI5Ljw_uRTp5W4l',
  backendUrl: 'https://stream-app-xyzn.onrender.com',
};

const keychainStorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    try {
      const res = await Keychain.getGenericPassword({
        service: `${AUTH_STORAGE_SERVICE}.${key}`,
      });
      return res ? res.password : null;
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    await Keychain.setGenericPassword(key, value, {
      service: `${AUTH_STORAGE_SERVICE}.${key}`,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      storage: Keychain.STORAGE_TYPE.AES_GCM,
    });
  },
  async removeItem(key: string): Promise<void> {
    await Keychain.resetGenericPassword({
      service: `${AUTH_STORAGE_SERVICE}.${key}`,
    });
  },
};

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

export function getSupabaseClient(
  supabaseUrl: string,
  supabaseAnonKey: string,
): SupabaseClient | null {
  const cleanUrl = supabaseUrl.trim();
  const cleanKey = supabaseAnonKey.trim();
  if (!cleanUrl || !cleanKey) {
    return null;
  }
  const sig = `${cleanUrl}|${cleanKey}`;
  if (cachedClient && cachedSignature === sig) {
    return cachedClient;
  }
  cachedClient = createClient(cleanUrl, cleanKey, {
    auth: {
      storage: keychainStorageAdapter,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  cachedSignature = sig;
  return cachedClient;
}

export async function loadAppConfig(): Promise<AppConfig> {
  try {
    const res = await Keychain.getGenericPassword({
      service: CONFIG_STORAGE_SERVICE,
    });
    if (res && res.password) {
      return { ...DEFAULT_APP_CONFIG, ...JSON.parse(res.password) };
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_APP_CONFIG;
}

export async function saveAppConfig(config: AppConfig): Promise<void> {
  await Keychain.setGenericPassword('config', JSON.stringify(config), {
    service: CONFIG_STORAGE_SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    storage: Keychain.STORAGE_TYPE.AES_GCM,
  });
}
