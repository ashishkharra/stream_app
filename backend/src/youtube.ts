import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { config } from './config';

export type ResolutionCap = '720p30' | '720p60' | '1080p30' | '1080p60';
export type PrivacyStatus = 'private' | 'unlisted' | 'public';

const RESOLUTION_TO_YOUTUBE: Record<
  ResolutionCap,
  { resolution: '720p' | '1080p'; frameRate: '30fps' | '60fps' }
> = {
  '720p30': { resolution: '720p', frameRate: '30fps' },
  '720p60': { resolution: '720p', frameRate: '60fps' },
  '1080p30': { resolution: '1080p', frameRate: '30fps' },
  '1080p60': { resolution: '1080p', frameRate: '60fps' },
};

export function clampResolutionCap(input?: string): ResolutionCap {
  if (
    input === '720p30' ||
    input === '720p60' ||
    input === '1080p30' ||
    input === '1080p60'
  ) {
    return input;
  }
  return '1080p60';
}

export function createOAuthClient() {
  return new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    config.googleRedirectUri,
  );
}

export function buildGoogleConsentUrl(state: string): string {
  const oauth2 = createOAuthClient();
  return oauth2.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/youtube'],
    state,
  });
}

export async function exchangeAuthCode(code: string): Promise<{
  refreshToken: string;
  channelTitle: string | null;
}> {
  const oauth2 = createOAuthClient();
  const { tokens } = await oauth2.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error(
      'Google did not return a refresh_token. Revoke app access and retry with prompt=consent.',
    );
  }
  oauth2.setCredentials(tokens);

  const yt = google.youtube({ version: 'v3', auth: oauth2 });
  const channelRes = await yt.channels.list({
    part: ['snippet'],
    mine: true,
  });
  const channelTitle = channelRes.data.items?.[0]?.snippet?.title ?? null;

  return {
    refreshToken: tokens.refresh_token,
    channelTitle,
  };
}

export async function createAndBindLiveBroadcast(params: {
  refreshToken: string;
  title: string;
  description: string;
  privacyStatus: PrivacyStatus;
  resolutionCap: ResolutionCap;
  thumbnailBase64?: string;
  thumbnailMimeType?: string;
}): Promise<{
  broadcastId: string;
  watchUrl: string;
  ingestUrl: string;
  streamKey: string;
}> {
  const oauth2 = createOAuthClient();
  oauth2.setCredentials({ refresh_token: params.refreshToken });
  const yt = google.youtube({ version: 'v3', auth: oauth2 });

  const ytSpec = RESOLUTION_TO_YOUTUBE[clampResolutionCap(params.resolutionCap)];

  const broadcastRes = await yt.liveBroadcasts.insert({
    part: ['snippet', 'status', 'contentDetails'],
    requestBody: {
      snippet: {
        title: params.title.trim().slice(0, 100),
        description: params.description.trim().slice(0, 5000),
        scheduledStartTime: new Date().toISOString(),
      },
      status: {
        privacyStatus: params.privacyStatus,
        selfDeclaredMadeForKids: false,
      },
      contentDetails: {
        enableAutoStart: true,
        enableAutoStop: true,
        monitorStream: { enableMonitorStream: false },
      },
    },
  });

  const broadcastId = broadcastRes.data.id;
  if (!broadcastId) {
    throw new Error('YouTube did not return a broadcast ID.');
  }

  const streamRes = await yt.liveStreams.insert({
    part: ['snippet', 'cdn'],
    requestBody: {
      snippet: {
        title: `${params.title.trim().slice(0, 80)} (${params.resolutionCap})`,
      },
      cdn: {
        frameRate: ytSpec.frameRate,
        resolution: ytSpec.resolution,
        ingestionType: 'rtmp',
      },
    },
  });

  const streamId = streamRes.data.id;
  const ingestionInfo = streamRes.data.cdn?.ingestionInfo;
  const streamKey = ingestionInfo?.streamName;
  const rawAddress =
    ingestionInfo?.rtmpsIngestionAddress ||
    ingestionInfo?.ingestionAddress ||
    'rtmps://a.rtmps.youtube.com/live2';

  if (!streamId || !streamKey) {
    throw new Error('YouTube did not return stream ingestion details.');
  }

  await yt.liveBroadcasts.bind({
    id: broadcastId,
    part: ['id', 'contentDetails'],
    streamId,
  });

  if (params.thumbnailBase64) {
    try {
      const cleanBase64 = params.thumbnailBase64.replace(/^data:image\/\w+;base64,/, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      await yt.thumbnails.set({
        videoId: broadcastId,
        media: {
          mimeType: params.thumbnailMimeType || 'image/jpeg',
          body: Readable.from(buf),
        },
      });
    } catch {
      // Non-fatal: continue broadcast even if thumbnail upload fails (e.g., unverified channel)
    }
  }

  const ingestUrl = rawAddress.startsWith('rtmps://')
    ? rawAddress
    : rawAddress.replace(/^rtmp:\/\//, 'rtmps://');

  return {
    broadcastId,
    watchUrl: `https://www.youtube.com/watch?v=${broadcastId}`,
    ingestUrl,
    streamKey,
  };
}

export async function completeLiveBroadcast(params: {
  refreshToken: string;
  broadcastId: string;
}): Promise<void> {
  const oauth2 = createOAuthClient();
  oauth2.setCredentials({ refresh_token: params.refreshToken });
  const yt = google.youtube({ version: 'v3', auth: oauth2 });

  try {
    await yt.liveBroadcasts.transition({
      broadcastStatus: 'complete',
      id: params.broadcastId,
      part: ['id', 'status'],
    });
  } catch {
    // Broadcast may already be auto-stopped or still in ready state
  }
}

export async function transitionBroadcastToLive(params: {
  refreshToken: string;
  broadcastId: string;
}): Promise<{ status: string }> {
  const oauth2 = createOAuthClient();
  oauth2.setCredentials({ refresh_token: params.refreshToken });
  const yt = google.youtube({ version: 'v3', auth: oauth2 });

  const bRes = await yt.liveBroadcasts.list({
    id: [params.broadcastId],
    part: ['status', 'contentDetails'],
  });
  const broadcast = bRes.data.items?.[0];
  const lifeCycle = broadcast?.status?.lifeCycleStatus || 'unknown';
  if (lifeCycle === 'live' || lifeCycle === 'liveStarting') {
    return { status: lifeCycle };
  }

  const streamId = broadcast?.contentDetails?.boundStreamId;
  if (streamId) {
    const sRes = await yt.liveStreams.list({
      id: [streamId],
      part: ['status'],
    });
    const streamStatus = sRes.data.items?.[0]?.status?.streamStatus;
    if (streamStatus !== 'active') {
      return { status: `waiting_ingest (${streamStatus || 'inactive'})` };
    }
  }

  try {
    const tRes = await yt.liveBroadcasts.transition({
      broadcastStatus: 'live',
      id: params.broadcastId,
      part: ['id', 'status'],
    });
    return { status: tRes.data.status?.lifeCycleStatus || 'live' };
  } catch {
    await yt.liveBroadcasts.transition({
      broadcastStatus: 'testing',
      id: params.broadcastId,
      part: ['id', 'status'],
    });
    const tRes = await yt.liveBroadcasts.transition({
      broadcastStatus: 'live',
      id: params.broadcastId,
      part: ['id', 'status'],
    });
    return { status: tRes.data.status?.lifeCycleStatus || 'live' };
  }
}
