/**
 * Scenario presets — deep-linkable prompts that pre-fill the customization
 * textarea and select a matching style. Each `id` maps to a static SEO
 * landing page under `public/scenarios/<id>.html`.
 *
 * Prompts are seeded from real user submissions surfaced in the weekly
 * user review — the archetypes users actually asked for.
 */
export type ScenarioStyle = 'realistic' | 'fantasy' | 'cool' | 'ultra';

export interface Scenario {
  id: string;
  style: ScenarioStyle;
  lang: 'en' | 'zh';
  promptEn: string;
  promptZh?: string;
}

export const SCENARIOS: Record<string, Scenario> = {
  'single-parent-twins': {
    id: 'single-parent-twins',
    style: 'realistic',
    lang: 'en',
    promptEn:
      'I am a well-off single father in the USA. I have boy-and-girl twins. We live in a comfortable suburb with good schools nearby.',
    promptZh: '我是美国一位收入不错的单亲父亲，有一对龙凤胎，住在学区良好的舒适郊区。',
  },
  'teen-mom': {
    id: 'teen-mom',
    style: 'realistic',
    lang: 'en',
    promptEn:
      'I am a 16-year-old first-time mom. The father is my long-term boyfriend and we live with his supportive family. My daughter has just been born and is healthy.',
    promptZh: '我是16岁的第一次做妈妈的青少年妈妈，孩子的爸爸是我的长期男友，我们和他支持我们的家人一起住。女儿刚出生，很健康。',
  },
  'anime-character-kid': {
    id: 'anime-character-kid',
    style: 'ultra',
    lang: 'en',
    promptEn:
      'My child grows up looking like a beloved anime character. Kind but a bit greedy, with an obsession for their favorite fandom. Make the ending feel like a coming-of-age anime episode.',
    promptZh: '我的孩子长大后长得像我喜欢的动漫角色，善良但有点贪心，对自己喜欢的作品很痴迷。结局请写成动漫成长番剧的感觉。',
  },
  'palace-drama-heir': {
    id: 'palace-drama-heir',
    style: 'fantasy',
    lang: 'zh',
    promptZh:
      '架空古代宫廷背景，孩子是皇储人选，母亲难产去世，父亲是当朝重臣。我是从小照顾这个孩子的贴身侍女。孩子最终性格沉稳冷静，有气场且强大。',
    promptEn:
      'Fictional ancient palace-drama setting. The child is a candidate for the imperial heir. His mother died in childbirth; his father is a senior court minister. I am the personal maid who has raised him since birth. The child grows up composed, cool-headed, and commanding.',
  },
  'western-fantasy-adopted-baby': {
    id: 'western-fantasy-adopted-baby',
    style: 'fantasy',
    lang: 'zh',
    promptZh:
      '西方奇幻背景，我是一位长生种男性精灵，容貌美艳、性格温柔。在森林中捡到了一个被遗弃的人类男婴，决定亲手把他抚养长大。',
    promptEn:
      'Western fantasy setting. I am a long-lived male elf, beautiful and gentle. In the forest I find an abandoned human baby boy and decide to raise him myself.',
  },
};

export const SCENARIO_IDS = Object.keys(SCENARIOS);
