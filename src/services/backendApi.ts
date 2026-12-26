import {
  PrivacyStatus,
  ResolutionPreset,
  SlotId,
  YouTubeSlotConnection,
} from '../types/stream';

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function fetchAuthStatus(
  backendUrl: string,
  accessToken: string,
): Promise<{ userEmail: string; slots: YouTubeSlotConnection[] }> {
  const base = normalizeBaseUrl(backendUrl);
  const res = await fetch(`${base}/auth/status`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const json = (await res.json()) as {
    userEmail: string;
    slots: YouTubeSlotConnection[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(json.error || 'Failed to fetch YouTube connection status.');
  }
  return json;
}

export function buildGoogleConnectUrl(
  backendUrl: string,
  accessToken: string,
  slotId: SlotId,
): string {
  const base = normalizeBaseUrl(backendUrl);
  return `${base}/auth/google/start?slot=${encodeURIComponent(
    slotId,
  )}&token=${encodeURIComponent(accessToken)}`;
}

export async function createYouTubeStream(
  backendUrl: string,
  accessToken: string,
  payload: {
    slotId: SlotId;
    title: string;
    description: string;
    privacyStatus: PrivacyStatus;
    resolutionCap: ResolutionPreset;
  },
): Promise<{
  broadcastId: string;
  watchUrl: string;
  ingestUrl: string;
  streamKey: string;
  resolutionCap: ResolutionPreset;
}> {
  const base = normalizeBaseUrl(backendUrl);
  const res = await fetch(`${base}/streams/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as {
    broadcastId: string;
    watchUrl: string;
    ingestUrl: string;
    streamKey: string;
    resolutionCap: ResolutionPreset;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(json.error || 'Failed to create YouTube live broadcast.');
  }
  return json;
}

export async function completeYouTubeStream(
  backendUrl: string,
  accessToken: string,
  broadcastId: string,
  slotId: SlotId,
): Promise<void> {
  const base = normalizeBaseUrl(backendUrl);
  await fetch(`${base}/streams/${encodeURIComponent(broadcastId)}/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ slotId }),
  });
}
