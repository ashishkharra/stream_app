import {
  PrivacyStatus,
  ResolutionPreset,
  SlotId,
  YouTubeSlotConnection,
} from '../types/stream';

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

async function parseJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `Server returned non-JSON response (HTTP ${res.status}). Wait a few seconds if Render is waking up and try again.`,
    );
  }
}

export async function autoSignupUser(
  backendUrl: string,
  email: string,
  password: string,
): Promise<void> {
  const base = normalizeBaseUrl(backendUrl);
  const res = await fetch(`${base}/auth/auto-signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
  if (!res.ok) {
    throw new Error(json.error || 'Failed to register or verify user.');
  }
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
  const json = await parseJsonSafe<{
    userEmail: string;
    slots: YouTubeSlotConnection[];
    error?: string;
  }>(res);
  if (!res.ok) {
    throw new Error(json.error || 'Failed to fetch YouTube connection status.');
  }
  return json;
}

export async function deleteRemoteSlot(
  backendUrl: string,
  accessToken: string,
  slotId: SlotId,
): Promise<void> {
  const base = normalizeBaseUrl(backendUrl);
  const res = await fetch(`${base}/auth/slots/${encodeURIComponent(slotId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const json = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
  if (!res.ok) {
    throw new Error(json.error || 'Failed to delete slot on server.');
  }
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
    thumbnailBase64?: string;
    thumbnailMimeType?: string;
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
  const json = await parseJsonSafe<{
    broadcastId: string;
    watchUrl: string;
    ingestUrl: string;
    streamKey: string;
    resolutionCap: ResolutionPreset;
    error?: string;
  }>(res);
  if (!res.ok) {
    throw new Error(json.error || 'Failed to create YouTube live broadcast.');
  }
  return json;
}

export async function transitionYouTubeStreamLive(
  backendUrl: string,
  accessToken: string,
  broadcastId: string,
  slotId: SlotId,
): Promise<{ status?: string }> {
  const base = normalizeBaseUrl(backendUrl);
  const res = await fetch(
    `${base}/streams/${encodeURIComponent(broadcastId)}/live`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ slotId }),
    },
  );
  return parseJsonSafe<{ status?: string }>(res).catch(() => ({}));
}

export async function completeYouTubeStream(
  backendUrl: string,
  accessToken: string,
  broadcastId: string,
  slotId: SlotId,
): Promise<void> {
  const base = normalizeBaseUrl(backendUrl);
  const res = await fetch(
    `${base}/streams/${encodeURIComponent(broadcastId)}/complete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ slotId }),
    },
  );
  await parseJsonSafe(res).catch(() => {});
}
