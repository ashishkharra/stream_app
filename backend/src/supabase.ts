import { createClient } from '@supabase/supabase-js';
import { NextFunction, Request, Response } from 'express';
import { config } from './config';

export const supabaseAdmin = createClient(
  config.supabaseUrl,
  config.supabaseServiceRoleKey,
  { auth: { persistSession: false } },
);

export interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    email: string;
  };
}

export async function verifySupabaseJwt(token: string): Promise<{
  id: string;
  email: string;
}> {
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user || !data.user.email) {
    throw new Error('Invalid or expired Supabase session.');
  }

  const email = data.user.email.toLowerCase();
  if (config.allowedUserEmails.length > 0) {
    if (!config.allowedUserEmails.includes(email)) {
      throw new Error('User is not in ALLOWED_USER_EMAILS.');
    }
  } else {
    const { data: allowedRow, error: allowErr } = await supabaseAdmin
      .from('allowed_users')
      .select('user_id')
      .eq('user_id', data.user.id)
      .maybeSingle();

    if (allowErr || !allowedRow) {
      throw new Error('User is not allowlisted in allowed_users.');
    }
  }

  return { id: data.user.id, email };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
    if (!token) {
      res.status(401).json({ error: 'Missing Bearer token.' });
      return;
    }
    req.authUser = await verifySupabaseJwt(token);
    next();
  } catch (err) {
    res.status(403).json({
      error: err instanceof Error ? err.message : 'Unauthorized.',
    });
  }
}
