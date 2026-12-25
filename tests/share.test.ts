import test from 'node:test';
import assert from 'node:assert/strict';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import share from '../api/share';
const host = 'new-project.supabase.co';
const portrait = `https://${host}/storage/v1/object/public/ending-cards/images/one.jpeg`;
function render(img: string, name = 'Hana') {
  let html = '';
  const res = { setHeader: () => {}, status: () => res, send: (value: string) => { html = value; return res; } };
  share({ query: { img, name, lang: 'en' } } as unknown as VercelRequest, res as unknown as VercelResponse);
  return html;
}
function meta(html: string, property: string) { return html.match(new RegExp(`<meta property="${property}" content="([^"]*)"`))?.[1].replaceAll('&amp;', '&'); }

test('personalized share previews use the configured image host, one escaping pass, and a unique URL', t => {
  const previous = process.env.SUPABASE_URL;
  t.after(() => { if (previous === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previous; });
  process.env.SUPABASE_URL = `https://${host}`;
  const html = render(portrait, 'A & B');
  assert.equal(meta(html, 'og:image'), portrait);
  assert.equal(meta(html, 'og:title'), 'I raised A & B on BabySim');
  assert.doesNotMatch(html, /&amp;amp;/);
  const url = new URL(meta(html, 'og:url')!);
  assert.equal(url.pathname, '/api/share'); assert.equal(url.searchParams.get('img'), portrait);
  assert.notEqual(meta(html, 'og:url'), meta(render(portrait.replace('one.jpeg', 'two.jpeg')), 'og:url'));
  assert.match(html, /class="cta" href="https:\/\/babysim.fun\/\?utm_source=share/);
});
test('share previews reject image host/protocol spoofing and escape markup in names', t => {
  const previous = process.env.SUPABASE_URL;
  t.after(() => { if (previous === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previous; });
  process.env.SUPABASE_URL = `https://${host}`;
  for (const img of [portrait.replace(host, `${host}.attacker.test`), portrait.replace('https:', 'http:'), portrait.replace(host, `user:secret@${host}`), portrait.replace('/ending-cards/', '/another-bucket/'), 'javascript:alert(1)']) {
    assert.equal(meta(render(img), 'og:image'), 'https://babysim.fun/og-image.png');
  }
  const html = render(portrait, '<img src=x onerror=alert(1)>');
  assert.doesNotMatch(html, /<img src=x/); assert.match(html, /&lt;img src=x/);
});
