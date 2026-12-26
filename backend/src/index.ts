import cors from 'cors';
import express, { Response } from 'express';
import helmet from 'helmet';
import { config } from './config';
import {
  decryptSecret,
  encryptSecret,
  signOAuthState,
  verifyOAuthState,
} from './crypto';
import {
  AuthenticatedRequest,
  requireAuth,
  supabaseAdmin,
  verifySupabaseJwt,
} from './supabase';
import {
  buildGoogleConsentUrl,
  clampResolutionCap,
  completeLiveBroadcast,
  createAndBindLiveBroadcast,
  exchangeAuthCode,
  PrivacyStatus,
} from './youtube';

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '64kb' }));

const VALID_SLOTS = new Set(['slot1', 'slot2', 'slot3']);
const VALID_PRIVACY = new Set(['private', 'unlisted', 'public']);

app.get('/health', (_req, res: Response) => {
  res.json({ ok: true, service: 'rtmps-push-backend' });
});

app.get('/auth/google/start', async (req, res: Response) => {
  try {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const token = bearer || queryToken;

    if (!token) {
      res.status(401).json({ error: 'Missing Supabase JWT token.' });
      return;
    }

    const user = await verifySupabaseJwt(token);
    const slotParam = typeof req.query.slot === 'string' ? req.query.slot : 'slot1';
    if (!VALID_SLOTS.has(slotParam)) {
      res.status(400).json({ error: 'Invalid slot parameter.' });
      return;
    }

    const state = signOAuthState(
      {
        userId: user.id,
        slotLabel: slotParam as 'slot1' | 'slot2' | 'slot3',
        exp: Date.now() + 10 * 60 * 1000,
      },
      config.tokenEncryptionKey,
    );

    const consentUrl = buildGoogleConsentUrl(state);
    res.redirect(consentUrl);
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Unable to start OAuth.',
    });
  }
});

app.get('/auth/google/callback', async (req, res: Response) => {
  try {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateToken = typeof req.query.state === 'string' ? req.query.state : '';

    if (!code || !stateToken) {
      res.status(400).send('Missing OAuth code or state.');
      return;
    }

    const state = verifyOAuthState(stateToken, config.tokenEncryptionKey);
    const { refreshToken, channelTitle } = await exchangeAuthCode(code);
    const encryptedRefreshToken = encryptSecret(
      refreshToken,
      config.tokenEncryptionKey,
    );

    const { error } = await supabaseAdmin.from('youtube_connections').upsert(
      {
        user_id: state.userId,
        slot_label: state.slotLabel,
        channel_title: channelTitle,
        encrypted_refresh_token: encryptedRefreshToken,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,slot_label' },
    );

    if (error) {
      throw new Error(`Failed to store encrypted connection: ${error.message}`);
    }

    const appRedirect = `rtmpspush://oauth-callback?status=connected&slot=${encodeURIComponent(
      state.slotLabel,
    )}&channel=${encodeURIComponent(channelTitle || 'YouTube Channel')}`;

    res
      .status(200)
      .send(
        `<html><body style="font-family:sans-serif;background:#0B0F17;color:#F9FAFB;padding:32px;text-align:center;">
          <h2>YouTube Connected (${state.slotLabel})</h2>
          <p>Channel: ${channelTitle || 'Connected'}</p>
          <p><a href="${appRedirect}" style="color:#60A5FA;font-size:18px;">Return to RTMPS Push App</a></p>
          <script>window.location.href = ${JSON.stringify(appRedirect)};</script>
        </body></html>`,
      );
  } catch (err) {
    res
      .status(400)
      .send(
        `OAuth callback failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
  }
});

app.get('/auth/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { data, error } = await supabaseAdmin
      .from('youtube_connections')
      .select('slot_label, channel_title, updated_at')
      .eq('user_id', userId);

    if (error) {
      throw new Error(error.message);
    }

    res.json({
      userEmail: req.authUser!.email,
      slots: data || [],
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load auth status.',
    });
  }
});

app.post('/streams/create', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.authUser!.id;
    const { slotId = 'slot1', title, description = '', privacyStatus = 'unlisted', resolutionCap } =
      req.body as {
        slotId?: string;
        title?: string;
        description?: string;
        privacyStatus?: string;
        resolutionCap?: string;
      };

    if (!VALID_SLOTS.has(slotId)) {
      res.status(400).json({ error: 'Invalid slotId.' });
      return;
    }
    if (!title || !title.trim()) {
      res.status(400).json({ error: 'Stream title is required.' });
      return;
    }
    const safePrivacy: PrivacyStatus = VALID_PRIVACY.has(privacyStatus)
      ? (privacyStatus as PrivacyStatus)
      : 'unlisted';
    const clampedResolution = clampResolutionCap(resolutionCap);

    const { data: conn, error: connErr } = await supabaseAdmin
      .from('youtube_connections')
      .select('encrypted_refresh_token')
      .eq('user_id', userId)
      .eq('slot_label', slotId)
      .maybeSingle();

    if (connErr || !conn) {
      res.status(404).json({
        error: `No YouTube channel connected for ${slotId}. Connect YouTube first.`,
      });
      return;
    }

    const refreshToken = decryptSecret(
      conn.encrypted_refresh_token,
      config.tokenEncryptionKey,
    );

    const created = await createAndBindLiveBroadcast({
      refreshToken,
      title: title.trim(),
      description: String(description || ''),
      privacyStatus: safePrivacy,
      resolutionCap: clampedResolution,
    });

    await supabaseAdmin.from('stream_sessions').insert({
      user_id: userId,
      slot_label: slotId,
      youtube_broadcast_id: created.broadcastId,
      stream_status: 'created',
      title: title.trim().slice(0, 100),
      resolution_cap: clampedResolution,
    });

    // Return streamKey strictly over TLS; never log streamKey on server
    res.json({
      broadcastId: created.broadcastId,
      watchUrl: created.watchUrl,
      ingestUrl: created.ingestUrl,
      streamKey: created.streamKey,
      resolutionCap: clampedResolution,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create YouTube broadcast.',
    });
  }
});

app.post(
  '/streams/:broadcastId/complete',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const broadcastId = String(req.params.broadcastId || '');
      const slotId =
        typeof req.body?.slotId === 'string' && VALID_SLOTS.has(req.body.slotId)
          ? req.body.slotId
          : 'slot1';

      const { data: conn } = await supabaseAdmin
        .from('youtube_connections')
        .select('encrypted_refresh_token')
        .eq('user_id', userId)
        .eq('slot_label', slotId)
        .maybeSingle();

      if (conn?.encrypted_refresh_token) {
        const refreshToken = decryptSecret(
          conn.encrypted_refresh_token,
          config.tokenEncryptionKey,
        );
        await completeLiveBroadcast({ refreshToken, broadcastId });
      }

      await supabaseAdmin
        .from('stream_sessions')
        .update({
          stream_status: 'complete',
          ended_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
        .eq('youtube_broadcast_id', broadcastId);

      res.json({ ok: true, broadcastId, status: 'complete' });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to complete stream session.',
      });
    }
  },
);

app.listen(config.port, () => {
  console.log(`RTMPS Push backend listening on port ${config.port}`);
});
