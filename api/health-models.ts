import net from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { supabaseAdmin } from './supabaseAdmin';
import { ARK_BASE_URL, arkApiKey, fallbackStoryModel, imageModel, premiumStoryModel, storyModel } from './models';

net.setDefaultAutoSelectFamilyAttemptTimeout(2_500);

export const config = { maxDuration: 60 };

/**
 * GET /api/health-models — run daily by Vercel Cron (see vercel.json).
 *
 * On 2026-10-23 Ark closed the story model and nobody noticed for two months.
 * This asks each configured model for a few tokens and checks that players are
 * still making choices, then emails ALERT_EMAIL if anything is wrong. It never
 * generates an image: an invalid size is rejected before any image is billed.
 */
type Check = { name: string; model?: string; ok: boolean; detail: string };

const MIN_GAMES_FOR_ACTIVITY_CHECK = 20;

async function ark(path: string, body: unknown): Promise<{ status: number; code: string }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(`${ARK_BASE_URL}${path}`, {
        method: 'POST', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${arkApiKey()}` },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({})) as { error?: { code?: string } };
      return { status: response.status, code: data.error?.code || '' };
    } catch {
      if (attempt >= 1) return { status: 0, code: 'unreachable' };
    }
  }
}

async function checkStory(name: string, model: string): Promise<Check> {
  const { status, code } = await ark('/chat/completions', { model, max_tokens: 5, messages: [{ role: 'user', content: 'Reply with OK' }] });
  // Busy is not broken: a rate limit clears by itself and play has a fallback.
  return { name, model, ok: status === 200 || status === 429, detail: status === 200 ? 'ok' : code || `http_${status}` };
}

async function checkImage(model: string): Promise<Check> {
  const { status, code } = await ark('/images/generations', { model, prompt: 'health check', size: '1x1' });
  // An open model rejects the size. A closed one rejects the model instead.
  const ok = status === 429 || (status === 400 && /InvalidParameter/i.test(code));
  return { name: 'portraits', model, ok, detail: ok ? 'ok' : code || `http_${status}` };
}

async function checkActivity(): Promise<Check> {
  const name = 'players making choices';
  const production = process.env.VERCEL_ENV === 'production';
  const events = process.env.EVENTS_TABLE || (production ? 'game_events' : 'game_events_shadow');
  const sessions = events.endsWith('_shadow') ? 'game_sessions_shadow' : 'game_sessions';
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [games, choices] = await Promise.all([
    supabaseAdmin.from(sessions).select('id', { count: 'exact', head: true }).gte('started_at', since),
    supabaseAdmin.from(events).select('id', { count: 'exact', head: true }).eq('type', 'choice').gte('occurred_at', since),
  ]);
  if (games.error || choices.error) return { name, ok: false, detail: 'database_unavailable' };
  const started = games.count ?? 0, chosen = choices.count ?? 0;
  return { name, ok: started < MIN_GAMES_FOR_ACTIVITY_CHECK || chosen > 0, detail: `${started} games, ${chosen} choices in 24h` };
}

async function sendAlert(failed: Check[]): Promise<boolean> {
  const to = process.env.ALERT_EMAIL, key = process.env.RESEND_API_KEY;
  if (!to || !key) return false;
  const lines = failed.map(check => `- ${check.name}${check.model ? ` (${check.model})` : ''}: ${check.detail}`).join('\n');
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'BabySim <noreply@babysim.fun>', to,
        subject: `BabySim needs attention: ${failed.map(check => check.name).join(', ')}`,
        text: `The daily check found a problem:\n\n${lines}\n\nModel names can be changed in Vercel with VOLCENGINE_CHAT_MODEL, VOLCENGINE_FALLBACK_MODEL, VOLCENGINE_PREMIUM_MODEL and VOLCENGINE_IMAGE_MODEL, then redeploying.` }),
    });
    return response.ok;
  } catch { return false; }
}

function authorized(req: VercelRequest, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`), actual = Buffer.from(String(req.headers.authorization || ''));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'cron_secret_not_configured' });
  if (!authorized(req, secret)) return res.status(401).json({ error: 'unauthorized' });

  const checks = await Promise.all([
    checkStory('standard story', storyModel()),
    checkStory('backup story', fallbackStoryModel()),
    checkStory('premium story', premiumStoryModel()),
    checkImage(imageModel()),
    checkActivity().catch((): Check => ({ name: 'players making choices', ok: false, detail: 'database_unavailable' })),
  ]);
  const failed = checks.filter(check => !check.ok);
  const alerted = failed.length ? await sendAlert(failed) : false;
  if (failed.length) console.error('babysim_health', JSON.stringify({ failed, alerted }));
  return res.status(failed.length ? 503 : 200).json({ ok: !failed.length, checks, alerted });
}
