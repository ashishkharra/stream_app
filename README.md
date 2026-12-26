# RTMPS Push — Automated Title + Description -> Go Live

**RTMPS Push** is an Android React Native live-streaming app backed by **Supabase** (Auth + Postgres audit/allowlist) and a **Node.js/Express** backend (Google OAuth + YouTube Data API v3), while keeping H.264/AAC encoding and RTMPS push on Android capped at **1080p60 max**.

## Architecture
- **Android Client (`src/`, `android/`):**
  - Supabase email/password sign-in stored in hardware-backed Android Keystore (`react-native-keychain` AES-GCM; zero plain `AsyncStorage`).
  - Per-slot (`Slot 1`–`Slot 3`) YouTube OAuth connection via `/auth/google/start` + `rtmpspush://oauth-callback` deep link.
  - Primary **Go Live** flow: **Title**, **Description**, **Privacy (`unlisted | public | private`)**, **Capture Source (`camera | screen`)**, and **Resolution Cap (`720p30`, `1080p30`, `1080p60` hard max)**.
  - Emergency **Manual Key (Advanced)** collapsible toggle in **Account & Slots**.
- **Node.js Backend (`backend/`):**
  - Verifies Supabase JWT and internal user allowlist (`ALLOWED_USER_EMAILS` or `public.allowed_users`).
  - Encrypts YouTube OAuth refresh tokens with **AES-256-GCM** (`TOKEN_ENCRYPTION_KEY`) before storing in `public.youtube_connections`.
  - `POST /streams/create` creates a YouTube `liveBroadcast` + `liveStream` (clamped to `1080p60` max), binds them, logs non-secret metadata in `public.stream_sessions`, and returns `{ broadcastId, watchUrl, ingestUrl, streamKey }` over TLS.
  - `POST /streams/:broadcastId/complete` transitions the broadcast to `complete` and marks the session finished.

## Deployment Env Vars (`backend/.env.example`)
- `PORT=4000`
- `SUPABASE_URL=https://<project>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY=<service-role-key>`
- `GOOGLE_CLIENT_ID=<oauth-client-id>.apps.googleusercontent.com`
- `GOOGLE_CLIENT_SECRET=<oauth-client-secret>`
- `GOOGLE_REDIRECT_URI=https://<your-backend-domain>/auth/google/callback`
- `TOKEN_ENCRYPTION_KEY=<64-char-hex-32-byte-key>`
- `ALLOWED_USER_EMAILS=user1@example.com,user2@example.com,user3@example.com`

## Google Cloud Console OAuth Setup (3 Internal Users)
1. Enable **YouTube Data API v3** in Google Cloud Console.
2. Configure **OAuth consent screen** as **External** in **Testing** mode (or **Internal** if Google Workspace).
3. Under **Test users**, add the 3 internal testers' Google email addresses.
4. Add scope: `https://www.googleapis.com/auth/youtube`.
5. Create **OAuth 2.0 Client ID** (Web application) and set **Authorized redirect URI** to `https://<your-backend-domain>/auth/google/callback`.

## Supabase Setup
1. Run [`backend/supabase/schema.sql`](backend/supabase/schema.sql) in Supabase SQL Editor.
2. Create the 3 internal users in **Authentication -> Users** and either add their emails to `ALLOWED_USER_EMAILS` or insert them into `public.allowed_users`.

## 15-Second End-to-End Test Checklist
1. Install [`android/app/build/outputs/apk/release/app-release.apk`](android/app/build/outputs/apk/release/app-release.apk) on your Android phone.
2. Open **Slots & Keys -> Edit Config**, enter `Backend URL`, `Supabase URL`, and `Supabase Anon Key`, then tap **Save Config**.
3. Sign in with one of the 3 allowlisted Supabase accounts.
4. Tap **Connect YouTube** on `Slot 1`, complete Google OAuth consent, and verify the app returns via `rtmpspush://oauth-callback` showing the connected channel title.
5. Switch to **Live Studio**, enter a **Title**, **Description**, choose **UNLISTED**, select **720p30**, and tap **Go Live on YouTube**.
6. Verify **LIVE** status, elapsed timer, bitrate/FPS telemetry, and tap the **YouTube Watch URL** to confirm the stream is live; stream for 15 seconds, then tap **Stop Stream** and verify `stream_sessions` is marked `complete`.
