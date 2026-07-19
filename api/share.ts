import { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * GET /api/share?img=<publicImageUrl>&name=<childName>&lang=<en|zh|es|ja>
 *
 * Returns a self-contained HTML page whose Open Graph / Twitter card meta
 * points at the user's ending image. Social crawlers (WhatsApp, Twitter/X,
 * Facebook, WeChat, iMessage, etc.) fetch this HTML and render a rich
 * preview showing the child's image + CTA.
 *
 * The image URL must live in our Supabase `ending-cards` bucket — arbitrary
 * URLs are rejected to prevent OG-image spoofing.
 */
const ALLOWED_IMAGE_HOST = 'xjrzbtzbdvyirtnupraz.supabase.co';
const ALLOWED_IMAGE_PATH_PREFIX = '/storage/v1/object/public/ending-cards/';

const escapeHtml = (raw: string) =>
  raw.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function isAllowedImage(img: string): boolean {
  try {
    const u = new URL(img);
    if (u.host !== ALLOWED_IMAGE_HOST) return false;
    if (!u.pathname.startsWith(ALLOWED_IMAGE_PATH_PREFIX)) return false;
    return true;
  } catch {
    return false;
  }
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  const rawImg = typeof req.query.img === 'string' ? req.query.img : '';
  const rawName = typeof req.query.name === 'string' ? req.query.name.slice(0, 40) : '';
  const rawLang = typeof req.query.lang === 'string' ? req.query.lang : 'en';
  const lang = ['en', 'zh', 'es', 'ja'].includes(rawLang) ? rawLang : 'en';

  const img = isAllowedImage(rawImg) ? rawImg : 'https://babysim.fun/og-image.png';
  const nameSafe = rawName ? escapeHtml(rawName) : '';

  const copy: Record<string, { title: string; desc: string; cta: string }> = {
    en: {
      title: nameSafe ? `I raised ${nameSafe} on BabySim` : 'A parenting story from BabySim',
      desc: nameSafe
        ? `See how ${nameSafe} grew up from birth to 18. Raise your own child on babysim.fun.`
        : 'Raise your own AI baby from birth to 18 on babysim.fun.',
      cta: 'Raise your own baby →',
    },
    zh: {
      title: nameSafe ? `我在 BabySim 养大了 ${nameSafe}` : '来自 BabySim 的养娃故事',
      desc: nameSafe
        ? `看看 ${nameSafe} 从出生到 18 岁的成长。在 babysim.fun 养你自己的娃。`
        : '在 babysim.fun 从零开始养一个 AI 宝宝到 18 岁。',
      cta: '开始养自己的娃 →',
    },
    es: {
      title: nameSafe ? `Crié a ${nameSafe} en BabySim` : 'Una historia de crianza en BabySim',
      desc: nameSafe
        ? `Mira cómo ${nameSafe} creció desde recién nacido hasta los 18. Cría a tu propio hijo en babysim.fun.`
        : 'Cría a tu propio bebé desde recién nacido hasta los 18 en babysim.fun.',
      cta: 'Cría a tu propio bebé →',
    },
    ja: {
      title: nameSafe ? `BabySim で ${nameSafe} を育てました` : 'BabySim の子育てストーリー',
      desc: nameSafe
        ? `${nameSafe} が 0 歳から 18 歳になるまでの物語。あなたも babysim.fun で育児を始めよう。`
        : 'babysim.fun で AI ベビーを 0 歳から 18 歳まで育てよう。',
      cta: '自分の赤ちゃんを育てる →',
    },
  };
  const { title, desc, cta } = copy[lang];
  const canonical = `https://babysim.fun/?utm_source=share&utm_medium=story_card`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Cache aggressively — the ID is essentially a content hash on the image URL.
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
  res.status(200).send(`<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}" />
<link rel="canonical" href="${canonical}" />

<meta property="og:type" content="article" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(desc)}" />
<meta property="og:image" content="${escapeHtml(img)}" />
<meta property="og:image:alt" content="${escapeHtml(nameSafe || 'Baby Simulator ending')}" />
<meta property="og:url" content="${canonical}" />
<meta property="og:site_name" content="Baby Simulator" />

<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(title)}" />
<meta name="twitter:description" content="${escapeHtml(desc)}" />
<meta name="twitter:image" content="${escapeHtml(img)}" />

<style>
  html,body { margin:0; padding:0; background:#FFF7F3; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color:#3d2b1f; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px 48px; text-align:center; }
  h1 { font-size: clamp(20px, 5vw, 28px); margin: 24px 0 8px; line-height:1.3; }
  p  { color:#6b5642; line-height:1.55; }
  .img { width:100%; max-width:640px; border-radius:16px; box-shadow:0 8px 32px rgba(0,0,0,0.08); }
  .cta {
    display:inline-block; margin-top:24px; padding:14px 24px;
    background:linear-gradient(135deg,#FF6B35 0%,#E55A2B 100%); color:#fff;
    border-radius:32px; text-decoration:none; font-weight:600; font-size:1.05rem;
    box-shadow:0 6px 16px rgba(255,107,53,0.35);
  }
  .cta:hover { transform: translateY(-2px); }
  .credit { margin-top:32px; font-size:0.85rem; color:#8a6f52; }
</style>
</head>
<body>
<main>
  <img class="img" src="${escapeHtml(img)}" alt="${escapeHtml(nameSafe || 'Ending image')}" loading="eager" />
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(desc)}</p>
  <a class="cta" href="${canonical}">${escapeHtml(cta)}</a>
  <div class="credit">babysim.fun</div>
</main>
</body>
</html>`);
}
