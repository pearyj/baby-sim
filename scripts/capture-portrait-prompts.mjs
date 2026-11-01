import fs from 'node:fs';
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.route('**/api/**', route => route.fulfill({ json: { success: true, credits: 0 } }));
await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
const fixtures = [];
try {
  await page.goto(process.env.BABYSIM_TEST_URL || 'http://127.0.0.1:5174');
  const data = JSON.parse(fs.readFileSync('scripts/eval-output/journey-live-ja.json', 'utf8'));
  const initial = JSON.parse(data.transports[0].reply);
  for (const [id, age, size] of [['actual-childhood-wide',7,'1920x640'],['actual-ending-square',18,'1024x1024']]) {
    const state = { ...data.ending, playerDescription: initial.playerDescription, childDescription: initial.childDescription,
      child: { ...data.ending.child, age }, player: { ...data.ending.player, age: initial.player.age + age - 1 },
      history: data.ending.history.filter(entry => entry.age <= age), feedbackText: null, currentQuestion: null };
    const summary = age === 18 ? data.ending.endingSummaryText : state.history.at(-1).outcome;
    const prompt = await page.evaluate(async ({ state, summary, size }) => {
      const { default: i18n } = await import('/src/i18n/index.ts'); await i18n.changeLanguage('ja');
      const { prepareEndingImagePrompt } = await import('/src/services/imageGenerationService.ts');
      return prepareEndingImagePrompt(state, summary, { size, customArtStyle: 'watercolor' });
    }, { state, summary, size });
    fixtures.push({ id, size, prompt });
  }
  fs.writeFileSync('scripts/eval-output/production-portrait-prompts.json', JSON.stringify(fixtures, null, 2));
  console.log(JSON.stringify({ fixtures: fixtures.map(({id,prompt}) => ({id,promptCharacters:prompt.length})), networkModelCalls: 0 }));
} finally { await browser.close(); }
