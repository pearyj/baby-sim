#!/usr/bin/env node
// Generate static SEO landing pages under public/scenarios/ from the shared
// scenario dictionary. Keeps HTML + prefill prompt in one source of truth.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outDir = path.join(projectRoot, 'public', 'scenarios');
fs.mkdirSync(outDir, { recursive: true });

const PAGES = {
  'single-parent-twins': {
    lang: 'en',
    title: 'Single Parent Twins Simulator — Raise Boy/Girl Twins',
    metaDesc:
      'Play the "single parent twins" scenario in Baby Simulator. Raise boy-and-girl twins as a solo mom or dad from birth to 18 in an AI-powered parenting simulation.',
    h1: 'Single Parent Twins Simulator',
    intro:
      'Raise boy-and-girl twins as a single parent. One of the most-requested scenarios by our players — a comfortable suburban household, two kids growing up with distinct personalities, and every choice you make shapes both of them at once.',
    prompts: [
      'I am Very well off single father. They Are boy And girl Twins. We live in USA.',
      'I am a widowed single mom raising newborn twin girls in a mid-sized city. We have savings but no help.',
      'Twin boys, single dad, work-from-home tech job, one baby is colicky and the other is unusually chill.',
    ],
    ctaText: 'Start this scenario →',
  },
  'teen-mom': {
    lang: 'en',
    title: 'Teen Mom Simulator — Raise a Baby at 16',
    metaDesc:
      'Play the teen-mom scenario in Baby Simulator: raise a baby as a 15-17 year old first-time mother in a coming-of-age AI parenting story.',
    h1: 'Teen Mom Simulator',
    intro:
      'You just gave birth at 16. Your boyfriend is nearby, his family is helping, and everyone still has homework due. This is one of the most emotionally-loaded scenarios players return to — figure out how to grow up while raising a baby at the same time.',
    prompts: [
      'I got pregnant at 14. The father is my long-term boyfriend. His family lets us live with them and helps us raise the baby.',
      'I am 16 and just gave birth to a daughter. I still have two years of high school left. My parents are strict but supportive.',
      'Teen mom at 17, boyfriend joined the army after the baby was born, I live with my grandma. We have very little money.',
    ],
    ctaText: 'Start this scenario →',
  },
  'anime-character-kid': {
    lang: 'en',
    title: 'Anime Character Kid Simulator — Raise a Fandom Self-Insert',
    metaDesc:
      'Play the anime-character-kid scenario: raise a virtual child styled after your favorite anime or manga character in an AI-powered parenting simulator.',
    h1: 'Anime Character Kid Simulator',
    intro:
      'Raise a child styled after your favorite anime or fandom character. Whether your kid looks like a JoJo cast member, has a JJK-inspired ability, or is written like a Studio Ghibli protagonist — the AI writes their coming-of-age story around the archetype you describe.',
    prompts: [
      'Make my baby boy look like Shigekiyo Yangu from JoJo\'s Bizarre Adventure Part 4. Kind but a bit greedy.',
      'My daughter is a JJK-inspired sorcerer trainee. She has a stubborn streak and a secret soft side.',
      'Studio-Ghibli-style protagonist child — curious, brave, and constantly wandering off to find adventures.',
    ],
    ctaText: 'Start this scenario →',
  },
  'palace-drama-heir': {
    lang: 'zh',
    title: '宫斗养储君模拟器 — Palace Drama Heir Simulator',
    metaDesc:
      '在 Baby Simulator 里体验宫斗背景下的养育模拟：作为侍女，从零开始把一位皇储候选人养大。真实用户点播率极高的养成剧本。',
    h1: '宫斗养储君模拟器',
    intro:
      '架空古代宫廷背景。你是从小照顾这位皇储候选人的贴身侍女。他的母亲难产去世，父亲位高权重却不闻不问。你要在权谋与人情之间，把他一点点养成沉稳、有气场的君主候选人。这是我们最受欢迎的中文剧本之一。',
    prompts: [
      '这个孩子是男性，架空西方帝国皇室旁支的孩子。母亲难产去世，父亲对孩子不闻不问。我是孩子的侍女，从孩子出生开始照顾他。',
      '孩子是作为皇储培养的，最终的性格是沉稳冷静，有气场且强大。',
      '古代宫廷背景，我是深受皇后信任的女官，被托付照看即将成为储君的小皇子。',
    ],
    ctaText: '开始这个剧本 →',
  },
  'western-fantasy-adopted-baby': {
    lang: 'zh',
    title: '西幻精灵养人类宝宝 — Elf Adopts Human Baby',
    metaDesc:
      '西幻背景下的养育模拟：长生种精灵/吸血鬼捡到人类男婴，从零把他养大。真实用户点播率极高的中文养成剧本。',
    h1: '西幻精灵养人类宝宝',
    intro:
      '西幻背景。你是长生种男性精灵，在森林中捡到了一个被遗弃的人类男婴。你决定亲手把他抚养长大，看他从襁褓中的婴孩，一步步长成属于人类的一生。是我们最受欢迎的中文西幻剧本之一。',
    prompts: [
      '西幻背景，我是长生种精灵，男性，容貌美艳，捡到了被丢弃的人类男婴。',
      '我是男性吸血鬼，美丽绝伦，优雅高贵，捡到一个被野兽袭击的夫妻的男婴。',
      '暮光之城同人背景设定，我是男性吸血鬼，容貌绝美艳丽，地位很高，住在古堡里，捡到一个父母被野兽杀死留下来的男婴。',
    ],
    ctaText: '开始这个剧本 →',
  },
};

const langLabel = (lang) => ({ en: 'en', zh: 'zh' }[lang] || 'en');
const homepage = 'https://babysim.fun/';

const escHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function pageHtml(id, page) {
  const url = `https://babysim.fun/scenarios/${id}.html`;
  const startUrl = `${homepage}?scenario=${encodeURIComponent(id)}&utm_source=seo&utm_medium=scenario_page&utm_campaign=${encodeURIComponent(id)}`;
  const relatedList = Object.entries(PAGES)
    .filter(([otherId]) => otherId !== id)
    .slice(0, 4)
    .map(([otherId, other]) => `      <li><a href="/scenarios/${otherId}.html">${escHtml(other.h1)}</a></li>`)
    .join('\n');
  const promptList = page.prompts
    .map((p) => `      <li>${escHtml(p)}</li>`)
    .join('\n');
  // Escape values before templating
  const title = escHtml(page.title);
  const desc = escHtml(page.metaDesc);
  const h1 = escHtml(page.h1);
  const intro = escHtml(page.intro);
  const cta = escHtml(page.ctaText);
  return `<!DOCTYPE html>
<html lang="${langLabel(page.lang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta name="description" content="${desc}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${url}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <meta name="theme-color" content="#FF6B35">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${desc}">
  <meta property="og:image" content="https://babysim.fun/og-image.png">
  <meta property="og:site_name" content="Baby Simulator">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${desc}">
  <meta name="twitter:image" content="https://babysim.fun/og-image.png">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "VideoGame",
    "name": "${h1}",
    "url": "${url}",
    "description": ${JSON.stringify(page.metaDesc)},
    "genre": "Simulation",
    "gamePlatform": "Web",
    "publisher": {
      "@type": "Organization",
      "name": "BabySim",
      "url": "${homepage}"
    }
  }
  </script>
  <style>
    :root {
      --brand: #FF6B35;
      --brand-dark: #E55A2B;
      --ink: #3d2b1f;
      --muted: #6b5642;
      --bg: #FFF7F3;
      --card-bg: rgba(255,255,255,0.85);
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.55; }
    header { padding: 20px; text-align: center; border-bottom: 1px solid rgba(0,0,0,0.05); }
    header a { color: var(--brand-dark); text-decoration: none; font-weight: 600; }
    main { max-width: 760px; margin: 0 auto; padding: 32px 20px 64px; }
    h1 { font-size: clamp(28px, 5.5vw, 40px); margin: 8px 0 16px; line-height: 1.2; }
    h2 { font-size: 22px; margin: 32px 0 12px; }
    p { color: var(--muted); }
    ul.prompts { padding: 0; list-style: none; }
    ul.prompts li { background: var(--card-bg); border-radius: 12px; padding: 14px 18px; margin: 10px 0; box-shadow: 0 4px 16px rgba(0,0,0,0.04); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    .cta-row { text-align: center; margin: 40px 0 24px; }
    .cta {
      display: inline-block; padding: 16px 32px;
      background: linear-gradient(135deg, var(--brand) 0%, var(--brand-dark) 100%);
      color: white; text-decoration: none; border-radius: 32px; font-weight: 700; font-size: 1.1rem;
      box-shadow: 0 8px 24px rgba(255,107,53,0.35);
    }
    .cta:hover { transform: translateY(-2px); box-shadow: 0 12px 28px rgba(255,107,53,0.45); }
    ul.related { padding-left: 20px; }
    ul.related a { color: var(--brand-dark); text-decoration: none; }
    ul.related a:hover { text-decoration: underline; }
    footer { text-align: center; color: var(--muted); font-size: 0.9rem; padding: 24px; }
  </style>
</head>
<body>
  <header>
    <a href="/">← Baby Simulator</a>
  </header>
  <main>
    <h1>${h1}</h1>
    <p>${intro}</p>

    <div class="cta-row">
      <a class="cta" href="${startUrl}">${cta}</a>
    </div>

    <h2>${page.lang === 'zh' ? '示例提示词' : 'Example prompts'}</h2>
    <p>${page.lang === 'zh' ? '这些是真实玩家在这个场景下使用过的开局，你可以直接复用或改写。' : 'Real player prompts we saw for this scenario — remix or use verbatim.'}</p>
    <ul class="prompts">
${promptList}
    </ul>

    <div class="cta-row">
      <a class="cta" href="${startUrl}">${cta}</a>
    </div>

    <h2>${page.lang === 'zh' ? '其他热门剧本' : 'Other popular scenarios'}</h2>
    <ul class="related">
${relatedList}
    </ul>
  </main>
  <footer>© BabySim · <a href="/" style="color:var(--brand-dark);">babysim.fun</a></footer>
</body>
</html>
`;
}

let count = 0;
for (const [id, page] of Object.entries(PAGES)) {
  const file = path.join(outDir, `${id}.html`);
  fs.writeFileSync(file, pageHtml(id, page));
  count++;
  console.log(`wrote ${path.relative(projectRoot, file)}`);
}
console.log(`\n${count} scenario pages generated.`);
