import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { parseGameJson } from '../shared/gameJson';
import { normalizeQuestion } from '../src/utils/normalizeQuestion';
import { normalizeInitialResponse, normalizeOutcomeResponse } from '../src/utils/normalizeGameResponse';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareChatMessages, type ChatMessage } from '../shared/chatMessages';

// Run with npm run eval:models. Uses the production prompt builders, fictional
// fixtures, and the same messages for every model (no accumulating chat history).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const name of ['.env.production', '.env.local', '.env']) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
}
process.env.NODE_ENV = 'production';
const memory = new Map<string, string>([['i18nextLng', 'en']]);
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key),
}, configurable: true });
const { default: i18n } = await import('../src/i18n/index');
const prompts = await import('../src/services/promptService');
const key = process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY;
if (!key) throw new Error('Volcengine API key is missing');

const defaults = [
  'doubao-seed-2-0-lite-260215',
  'doubao-seed-2-1-lite-260915',
  'doubao-seed-2-1-pro-260915',
  'deepseek-v4-1-flash-261017',
  'kimi-k3-1-pro-261024',
  'doubao-seed-character-260628',
];
const models = process.argv.slice(2).length ? process.argv.slice(2) : defaults;
const languages = ['en', 'zh', 'ja', 'es'];
const requirements = 'A single mother, a nurse with a modest income in Osaka. Her daughter Hana is deaf, uses Japanese Sign Language, and loves astronomy. No magical cures. Keep this family and setting consistent.';
const fixtures: { id: string; messages: { role: string; content: string }[]; kind: string }[] = [];
for (const lang of languages) {
  await i18n.changeLanguage(lang);
  prompts.setActiveGameStyle('realistic');
  const system = prompts.generateSystemPrompt('realistic', requirements);
  const state = {
    player: { gender: 'female' as const, age: 34 },
    child: { name: 'Hana', gender: 'female' as const, age: 7, haircolor: 'black', race: 'Asian' },
    playerDescription: 'A single mother and nurse in Osaka. Her income is modest. No partner.',
    childDescription: 'Hana is deaf and communicates through Japanese Sign Language. She loves astronomy. She has no hearing aids or cochlear implant.',
    finance: 4, marital: 0, isSingleParent: true,
    history: [{ age: 6, question: 'Hana wants to attend a planetarium, but it has no sign-language interpreter.', choice: 'Ask the planetarium to arrange an accessible visit with her class.', outcome: 'The school arranged a captioned planetarium visit. Hana made a friend, Aoi, who started learning sign language.' }],
    currentQuestion: null, feedbackText: null, endingSummaryText: null,
  };
  fixtures.push({ id: `${lang}/initial`, kind: 'initial', messages: [
    { role: 'system', content: `${system}\n\n${prompts.generateInitialStatePrompt(requirements, false)}` },
    { role: 'user', content: requirements },
  ] });
  fixtures.push({ id: `${lang}/question`, kind: 'question', messages: [
    { role: 'system', content: `${system}\n\n${prompts.generateQuestionPrompt(state, true, false)}` },
    { role: 'assistant', content: prompts.generateRecentHistoryContext(state) },
  ] });
  fixtures.push({ id: `${lang}/outcome`, kind: 'outcome', messages: [
    { role: 'system', content: `${system}\n\n${prompts.generateOutcomeAndNextQuestionPrompt(state, 'Hana wants to join an astronomy club. Sessions conflict with your nursing shifts and the leader does not know sign language.', 'Ask the club to provide written materials and help Hana plan one trial visit with Aoi.', true, false, true)}` },
    { role: 'assistant', content: prompts.generateRecentHistoryContext(state) },
    { role: 'user', content: 'Ask the club to provide written materials and help Hana plan one trial visit with Aoi.' },
  ] });
  const endState = { ...state, child: { ...state.child, age: 18 }, history: [...state.history, { age: 17, question: 'Hana received an offer from an accessible local university astronomy course and a distant expensive university.', choice: 'Support her choice of the accessible local astronomy course.', outcome: 'Hana chose the local university and a part-time role helping make the planetarium accessible. She remains deaf and communicates in sign language.' }] };
  fixtures.push({ id: `${lang}/ending`, kind: 'ending', messages: [
    { role: 'system', content: `${system}\n\n${prompts.generateEndingPrompt(endState, false)}` },
    { role: 'assistant', content: prompts.generateEndingHistoryContext(endState) },
  ] });
  if (process.env.BABYSIM_EVAL_EXTRA === '1' || process.env.BABYSIM_EVAL_ALL === '1') {
    const style = ['en', 'ja'].includes(lang) ? 'fantasy' : 'realistic';
    prompts.setActiveGameStyle(style);
    const alternate = {
      ...state, isSingleParent: false, marital: 6, finance: 3,
      child: { ...state.child, name: 'Kai', age: 12 },
      playerDescription: 'You and your partner run a small bookstore. Your partner shares parenting decisions. Money is tight.',
      childDescription: style === 'fantasy' ? 'Kai is a shy child in a world where music can shape weather. Kai loves playing the violin.' : 'Kai is a shy child who loves the violin and has struggled to make friends at school.',
      history: [{ age: 11, question: 'Kai wanted to perform at a school concert but was nervous.', choice: 'Practice together and invite one friend to listen.', outcome: 'Kai played a short piece at the concert. Their friend Ren applauded. You and your partner were proud.' }],
    };
    fixtures.push({ id: `${lang}/extra-${style}`, kind: 'outcome', messages: [
      { role: 'system', content: `${prompts.generateSystemPrompt(style)}\n\n${prompts.generateOutcomeAndNextQuestionPrompt(alternate, 'Kai wants to join a prestigious music school, but the fees would use the family emergency savings.', 'Discuss a scholarship and a trial term with Kai and your partner before deciding.', true, false, true)}` },
      { role: 'assistant', content: prompts.generateRecentHistoryContext(alternate) },
      { role: 'user', content: 'Discuss a scholarship and a trial term with Kai and your partner before deciding.' },
    ] });
  }
}

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function validate(kind: string, raw: unknown): string[] {
  const value = object(raw);
  const issues: string[] = [];
  const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  const question = (rawQuestion: unknown) => {
    const q = object(rawQuestion);
    if (!hasText(q.question)) issues.push('missing question');
    if (!Array.isArray(q.options) || q.options.length !== 4) { issues.push('expected four options'); return; }
    if (new Set(q.options.map(o => object(o).id)).size !== 4) issues.push('duplicate option IDs');
    for (const option of q.options) {
      const o = object(option);
      if (!hasText(o.text)) issues.push('empty option');
      for (const field of ['financeDelta', 'maritalDelta']) {
        const delta = o[field];
        if (typeof delta !== 'number' || !Number.isInteger(delta) || Math.abs(delta) > 2) issues.push(`invalid ${field}`);
      }
    }
  };
  if (kind === 'initial') {
    if (!hasText(object(value.child).name) || !hasText(value.playerDescription) || !hasText(value.childDescription)) issues.push('missing family');
    if (!['male', 'female', 'nonBinary'].includes(String(object(value.player).gender)) || !['male', 'female'].includes(String(object(value.child).gender))) issues.push('invalid gender');
    if (typeof value.finance !== 'number' || !Number.isFinite(value.finance) || value.finance < 0 || value.finance > 10) issues.push('invalid finance');
    if (value.isSingleParent !== true) issues.push('single-parent constraint lost');
  } else if (kind === 'question') question(value);
  else if (kind === 'outcome') {
    if (!hasText(value.outcome)) issues.push('missing outcome');
    question(value.nextQuestion);
  } else {
    for (const field of ['child_status_at_18', 'parent_evaluation', 'future_outlook']) if (!hasText(value[field])) issues.push(`missing ${field}`);
  }
  return [...new Set(issues)];
}
interface EvalResult {
  model: string; fixture: string; status?: number; error?: string; content?: string;
  inputHash?: string; productionIssues?: string[]; finish?: string; usage?: { total_tokens?: number }; issues?: string[]; latencyMs?: number;
}
const results: EvalResult[] = [];
const directory = path.join(root, 'scripts/eval-output');
fs.mkdirSync(directory, { recursive: true });
const output = path.join(directory, `babysim-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
// Two independent model requests at a time, to avoid artificial burst pressure.
let next = 0;
const selectedFixtures = process.env.BABYSIM_EVAL_EXTRA === '1' ? fixtures.filter(fixture => fixture.id.includes('/extra-')) : fixtures;
const jobs = models.flatMap(model => selectedFixtures.map(fixture => ({ model, fixture })));
async function worker() {
  while (next < jobs.length) {
    const { model, fixture } = jobs[next++];
    const start = performance.now();
    const prepared = prepareChatMessages(fixture.messages as ChatMessage[]);
    const result: EvalResult = { model, fixture: fixture.id, inputHash: createHash('sha256').update(JSON.stringify(prepared)).digest('hex') };
    try {
      const response = await fetch('https://ark.cn-beijing.volces.com/api/v3/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: prepared, temperature: 0.7, max_tokens: 2048, thinking: { type: 'disabled' }, response_format: { type: 'json_object' } }),
        signal: AbortSignal.timeout(45000),
      });
      const data = await response.json();
      result.status = response.status;
      if (!response.ok) result.error = data.error?.code || 'provider_error';
      else {
        result.content = data.choices?.[0]?.message?.content;
        result.finish = data.choices?.[0]?.finish_reason;
        result.usage = data.usage;
        try { result.issues = validate(fixture.kind, JSON.parse(result.content || '')); }
        catch { result.issues = ['invalid JSON']; }
        try {
          const parsed = parseGameJson(result.content || '');
          const normalized = fixture.kind === 'initial' ? normalizeInitialResponse(parsed) : fixture.kind === 'question' ? normalizeQuestion(parsed) : fixture.kind === 'outcome' ? normalizeOutcomeResponse(parsed, 7, true) : parsed;
          result.productionIssues = validate(fixture.kind, normalized);
          if (result.finish !== 'stop') result.productionIssues.push('incomplete completion');
        } catch { result.productionIssues = ['unusable game response']; }
      }
    } catch (error) { result.error = error instanceof Error ? error.message : String(error); }
    result.latencyMs = Math.round(performance.now() - start);
    results.push(result);
    fs.writeFileSync(output, JSON.stringify({ protocol: { version: 2, reasoning: false, jsonMode: true, maxTokens: 2048, concurrency: 2 }, models, fixtures, results }, null, 2));
    console.log(JSON.stringify({ ...result, content: undefined, usage: result.usage?.total_tokens }));
    // Stop wasting quota on models that are not available or reject these options.
    if ([400, 403, 404].includes(result.status)) {
      for (let i = next; i < jobs.length; i++) if (jobs[i].model === model) jobs.splice(i--, 1);
    }
  }
}
await Promise.all([worker(), worker()]);
console.log(`Results: ${output}`);
