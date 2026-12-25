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
  promptJa?: string;
  promptEs?: string;
  /** Short label. Present only for scenarios offered as quick picks on the start screen. */
  label?: Record<'en' | 'zh' | 'ja' | 'es', string>;
}

export const SCENARIOS: Record<string, Scenario> = {
  'single-parent-twins': {
    id: 'single-parent-twins',
    style: 'realistic',
    lang: 'en',
    promptEn:
      'I am a well-off single father in the USA. I have boy-and-girl twins. We live in a comfortable suburb with good schools nearby.',
    promptZh: '我是美国一位收入不错的单亲父亲，有一对龙凤胎，住在学区良好的舒适郊区。',
    promptJa: '私はアメリカに住む、経済的に余裕のあるシングルファザーです。男女の双子がいて、よい学校の近くの住み心地のよい郊外で暮らしています。',
    promptEs: 'Soy un padre soltero con buena situación económica en Estados Unidos. Tengo mellizos, un niño y una niña, y vivimos en un barrio cómodo con buenas escuelas cerca.',
    label: { en: 'Single dad, twins', zh: '单亲爸爸与龙凤胎', ja: 'シングルファザーと双子', es: 'Papá soltero con mellizos' },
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
    style: 'cool',
    lang: 'en',
    promptEn:
      'My child grows up looking like a beloved anime character. Kind but a bit greedy, with an obsession for their favorite fandom. Make the ending feel like a coming-of-age anime episode.',
    promptZh: '我的孩子长大后长得像我喜欢的动漫角色，善良但有点贪心，对自己喜欢的作品很痴迷。结局请写成动漫成长番剧的感觉。',
    promptJa: '私の子どもは、人気アニメのキャラクターのような雰囲気に育ちます。優しいけれど少し欲張りで、好きな作品に夢中です。結末は青春アニメの一話のように描いてください。',
    promptEs: 'Mi hijo crece con el aire de un querido personaje de anime. Es amable pero un poco codicioso y vive obsesionado con su serie favorita. Que el final parezca un episodio de anime sobre crecer.',
    label: { en: 'Anime-style kid', zh: '动漫主角娃', ja: 'アニメの主人公みたいな子', es: 'Como en un anime' },
  },
  'palace-drama-heir': {
    id: 'palace-drama-heir',
    style: 'fantasy',
    lang: 'zh',
    promptZh:
      '架空古代宫廷背景，孩子是皇储人选，母亲难产去世，父亲是当朝重臣。我是从小照顾这个孩子的贴身侍女。孩子最终性格沉稳冷静，有气场且强大。',
    promptEn:
      'Fictional ancient palace-drama setting. The child is a candidate for the imperial heir. His mother died in childbirth; his father is a senior court minister. I am the personal maid who has raised him since birth. The child grows up composed, cool-headed, and commanding.',
    promptJa: '架空の古代宮廷が舞台。子どもは皇位継承者の候補で、母は出産で亡くなり、父は朝廷の重臣です。私は幼い頃からこの子を世話してきた侍女です。子どもは冷静沈着で、威厳のある人物に育ちます。',
    promptEs: 'Ambientado en un palacio antiguo ficticio. El niño es candidato a heredero imperial. Su madre murió en el parto y su padre es un alto ministro de la corte. Yo soy la doncella que lo ha criado desde que nació. Crece sereno, prudente e imponente.',
    label: { en: 'Palace heir', zh: '宫廷皇储', ja: '宮廷の世継ぎ', es: 'Heredero de palacio' },
  },
  'western-fantasy-adopted-baby': {
    id: 'western-fantasy-adopted-baby',
    style: 'fantasy',
    lang: 'zh',
    promptZh:
      '西方奇幻背景，我是一位长生种男性精灵，容貌美艳、性格温柔。在森林中捡到了一个被遗弃的人类男婴，决定亲手把他抚养长大。',
    promptEn:
      'Western fantasy setting. I am a long-lived male elf, beautiful and gentle. In the forest I find an abandoned human baby boy and decide to raise him myself.',
    promptJa: '西洋ファンタジーの世界。私は長命で美しく、心優しい男性のエルフです。森で捨てられた人間の男の赤ちゃんを見つけ、自分の手で育てると決めました。',
    promptEs: 'Mundo de fantasía occidental. Soy un elfo longevo, bello y amable. En el bosque encuentro a un bebé humano abandonado y decido criarlo yo mismo.',
    label: { en: 'Elf adopts a human baby', zh: '精灵收养人类男婴', ja: 'エルフと人間の赤ちゃん', es: 'Un elfo adopta a un bebé' },
  },
};

export function scenarioPrompt(scenario: Scenario, language: string): string {
  const localized = { zh: scenario.promptZh, ja: scenario.promptJa, es: scenario.promptEs } as Record<string, string | undefined>;
  return localized[language] || scenario.promptEn;
}

export const QUICK_PICKS = Object.values(SCENARIOS).filter(scenario => scenario.label);

export const SCENARIO_IDS = Object.keys(SCENARIOS);
