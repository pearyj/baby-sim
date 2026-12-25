import type { VercelRequest } from '@vercel/node';

export function siteOrigin(req: VercelRequest) {
  const configured = process.env.APP_ORIGIN || 'https://www.babysim.fun';
  const allowed = new Set(['https://babysim.fun', 'https://www.babysim.fun', new URL(configured).origin]);
  for (const hostname of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) if (hostname) allowed.add(`https://${hostname}`);
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  try {
    const url = new URL(origin);
    if (allowed.has(url.origin)) return url.origin;
    if (process.env.NODE_ENV === 'development' && ['localhost', '127.0.0.1'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol)) return url.origin;
  } catch { /* Non-browser clients use the configured canonical origin. */ }
  return new URL(configured).origin;
}
