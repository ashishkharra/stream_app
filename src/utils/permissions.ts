import { PermissionsAndroid, Permission, Platform } from 'react-native';
import { SourceMode } from '../types/stream';

export async function requestStreamPermissions(
  sourceMode: SourceMode,
): Promise<{ granted: boolean; missing: string[] }> {
  if (Platform.OS !== 'android') {
    return { granted: false, missing: ['android'] };
  }

  const required: Permission[] = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  if (sourceMode === 'camera') {
    required.push(PermissionsAndroid.PERMISSIONS.CAMERA);
  }
  if (
    typeof Platform.Version === 'number' &&
    Platform.Version >= 33 &&
    PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
  ) {
    required.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }

  const results = await PermissionsAndroid.requestMultiple(required);
  const missing = required.filter(
    perm => results[perm] !== PermissionsAndroid.RESULTS.GRANTED,
  );

  return {
    granted: missing.length === 0,
    missing,
  };
}
