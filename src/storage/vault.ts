import * as Keychain from 'react-native-keychain';
import { SlotId, StreamProfile } from '../types/stream';
import { createDefaultProfile } from '../utils/validation';

const VAULT_SERVICE_PREFIX = 'com.rtmpspush.vault.';
const SLOT_IDS: SlotId[] = ['slot1', 'slot2', 'slot3'];

function serviceForSlot(id: SlotId): string {
  return `${VAULT_SERVICE_PREFIX}${id}`;
}

/**
 * Loads all 3 stream profile slots from hardware-backed Android Keystore
 * via react-native-keychain. Never falls back to unencrypted AsyncStorage.
 */
export async function loadProfiles(): Promise<Record<SlotId, StreamProfile>> {
  const result: Record<SlotId, StreamProfile> = {
    slot1: createDefaultProfile('slot1'),
    slot2: createDefaultProfile('slot2'),
    slot3: createDefaultProfile('slot3'),
  };

  await Promise.all(
    SLOT_IDS.map(async id => {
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
        // Keep default empty profile if slot is uninitialized or unreadable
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
