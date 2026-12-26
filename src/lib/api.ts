import { supabase } from './supabase';

const DEFAULT_API_URL = 'https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api';

/**
 * Authenticated POST to the Nyander Edge Function.
 * Sends the Supabase access token so the backend derives the user identity
 * from the JWT instead of trusting client-supplied IDs.
 */
export async function apiPost(path: string, body: unknown): Promise<Response> {
  const { data: { session } } = await supabase.auth.getSession();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
  const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (anon) headers.apikey = anon;
  const base = process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL;
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}
