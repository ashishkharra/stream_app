import * as Keychain from 'react-native-keychain';
import { SlotId, StreamProfile } from '../types/stream';
import { createDefaultProfile } from '../utils/validation';

const VAULT_SERVICE_PREFIX = 'com.rtmpspush.vault.';
const SLOT_ORDER_SERVICE = 'com.rtmpspush.slotorder';
const DEFAULT_SLOTS: SlotId[] = ['slot1', 'slot2', 'slot3'];

function serviceForSlot(id: SlotId): string {
  return `${VAULT_SERVICE_PREFIX}${id}`;
}

export async function loadSlotOrder(): Promise<SlotId[]> {
  try {
    const creds = await Keychain.getGenericPassword({
      service: SLOT_ORDER_SERVICE,
    });
    if (creds && creds.password) {
      const parsed = JSON.parse(creds.password) as SlotId[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_SLOTS;
}

export async function saveSlotOrder(slotOrder: SlotId[]): Promise<void> {
  await Keychain.setGenericPassword('order', JSON.stringify(slotOrder), {
    service: SLOT_ORDER_SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    storage: Keychain.STORAGE_TYPE.AES_GCM,
  });
}

/**
 * Loads all stream profile slots from hardware-backed Android Keystore
 * via react-native-keychain. Never falls back to unencrypted AsyncStorage.
 */
export async function loadProfiles(
  slotIds: SlotId[] = DEFAULT_SLOTS,
): Promise<Record<SlotId, StreamProfile>> {
  const result: Record<SlotId, StreamProfile> = {};
  for (const id of slotIds) {
    result[id] = createDefaultProfile(id);
  }

  await Promise.all(
    slotIds.map(async id => {
      try {
        const creds = await Keychain.getGenericPassword({
          service: serviceForSlot(id),
        });
        if (creds && creds.password) {
          const parsed = JSON.parse(creds.password) as Partial<StreamProfile>;
          result[id] = {
            ...createDefaultProfile(id),
            ...parsed,
            id,
          };
        }
      } catch {
        // Keep default empty profile if slot is uninitialized
      }
    }),
  );

  return result;
}

/**
 * Persists a single StreamProfile into hardware-backed Android Keystore.
 */
export async function saveProfile(profile: StreamProfile): Promise<void> {
  const payload = JSON.stringify({
    ...profile,
    ingestUrl: profile.ingestUrl.trim(),
    streamKey: profile.streamKey.trim(),
  });

  const saved = await Keychain.setGenericPassword(profile.id, payload, {
    service: serviceForSlot(profile.id),
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    storage: Keychain.STORAGE_TYPE.AES_GCM,
  });

  if (!saved) {
    throw new Error('Failed to store stream profile in Android Keystore.');
  }
}

/**
 * Deletes a slot's encrypted profile from Android Keystore.
 */
export async function deleteProfile(id: SlotId): Promise<void> {
  await Keychain.resetGenericPassword({
    service: serviceForSlot(id),
  });
}
