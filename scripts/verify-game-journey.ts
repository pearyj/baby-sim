import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'vite';
import { chromium, type Page } from 'playwright';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const live = process.env.BABYSIM_LIVE_MODELS === '1';
const faults = process.env.BABYSIM_TEST_FAULTS === '1';
const premium = process.env.BABYSIM_TEST_PREMIUM === '1';
process.env.CREDITS_TABLE = 'credits_shadow';
let outcomeFixtureCalls = 0, endingFixtureCalls = 0;
if (live) {
  const values: Record<string, string> = {};
  for (const name of ['.env.production', '.env.local', '.env']) {
    if (!fs.existsSync(name)) continue;
    for (const line of fs.readFileSync(name, 'utf8').split('\n')) {
      const match = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
      if (match && !values[match[1]]) values[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  process.env.ARK_API_KEY ||= values.ARK_API_KEY || values.VOLCENGINE_LLM_API_KEY || values.VITE_VOLCENGINE_LLM_API_KEY;
  if (!process.env.ARK_API_KEY) throw new Error('Volcengine key missing');
}
process.env.NODE_ENV = 'production';
process.env.SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_KEY = 'local-test-only';
const { default: chat } = await import('../api/chat');
const { supabaseAdmin } = await import('../api/supabaseAdmin');
const db = premium ? new (await import('@electric-sql/pglite')).PGlite() : null;
if (db) {
  await db.exec('create role anon; create role authenticated; create role service_role; create table credits_shadow(id bigserial primary key,anon_id text,email text,credits numeric);');
  await db.exec(fs.readFileSync('scripts/migrations/20261101-generation-billing.sql', 'utf8'));
  supabaseAdmin.rpc = (async (name: string, args: Record<string, unknown>) => {
    try {
      const entries = Object.entries(args);
      const parameters = entries.map(([key], index) => `${key} => $${index + 1}`).join(',');
      const result = await db.query<{ result: unknown }>(`select ${name}(${parameters}) as result`, entries.map(([, value]) => value && typeof value === 'object' ? JSON.stringify(value) : value));
      return { data: result.rows[0].result, error: null };
    } catch { return { data: null, error: { code: 'local_test_database_error' } }; }
  }) as typeof supabaseAdmin.rpc;
}
const server = http.createServer();
const vite = await createServer({ mode: 'production', logLevel: 'error', server: { middlewareMode: true, hmr: { server }, watch: { ignored: ['**/*'] } },
  define: { 'import.meta.env.VITE_DIRECT_API_MODE': '"false"', 'import.meta.env.VITE_SUPABASE_URL': '"http://127.0.0.1:1"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"local-test-only"' } });
let modelCalls = 0;
const transports: { status: number; reply: string; finishReason?: string }[] = [];
const requestMetrics: { durationMs: number; customized: boolean; streaming: boolean }[] = [];
server.on('request', async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return vite.middlewares(req, res);
  res.setHeader('Content-Type', 'application/json');
  if (url.pathname !== '/api/chat') {
    if (db && url.pathname === '/api/credits') {
      const result = await db.query<{ balance: string }>('select coalesce(sum(credits),0)::text as balance from credits_shadow where anon_id = $1', [url.searchParams.get('anonId')]);
      return res.end(JSON.stringify({ credits: Number(result.rows[0].balance) }));
    }
    return res.end(JSON.stringify(url.pathname === '/api/credits' ? { credits: 0 } : { success: true, verified: false }));
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const request = req as unknown as VercelRequest;
  request.body = JSON.parse(Buffer.concat(chunks).toString());
  request.query = Object.fromEntries(url.searchParams);
  const response = res as unknown as VercelResponse;
  response.status = code => { res.statusCode = code; return response; };
  response.json = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); return response; };
  modelCalls++;
  const pieces: string[] = [];
  const write = res.write.bind(res), end = res.end.bind(res);
  res.write = ((chunk: string | Buffer, ...args: unknown[]) => { pieces.push(String(chunk)); return write(chunk, ...args as []); }) as typeof res.write;
  res.end = ((chunk?: string | Buffer, ...args: unknown[]) => { if (chunk) pieces.push(String(chunk)); return end(chunk, ...args as []); }) as typeof res.end;
  res.once('finish', () => {
    const raw = pieces.join(''); let reply = '', finishReason: string | undefined;
    try { reply = JSON.parse(raw).choices?.[0]?.message?.content || raw; }
    catch { for (const line of raw.split('\n')) if (line.startsWith('data:') && !line.includes('[DONE]')) {
      try { const frame = JSON.parse(line.slice(5)); reply += frame.choices?.[0]?.delta?.content || ''; finishReason = frame.choices?.[0]?.finish_reason || finishReason; } catch {}
    } }
    transports.push({ status: res.statusCode, reply, finishReason });
  });
  const began = performance.now();
  res.once('finish', () => requestMetrics.push({ durationMs: Math.round(performance.now() - began), customized: request.body.messages.some((message: { content: string }) => message.content.includes('Preserve these facts throughout the story.')), streaming: request.body.streaming === true }));
  if (live) return chat(request, response);
  // Fault-free fixtures test the real UI/store/stream pipeline without model spend.
  const messages = request.body.messages as { content: string }[];
  const all = messages.map(message => message.content).join('\n');
  const kind = all.includes('child_status_at_18') ? 'ending' : all.includes('"outcome"') ? 'outcome' : all.includes('"playerDescription"') ? 'initial' : 'question';
  const question = { question: 'Hana wants to explore the stars. What will you do?', options: ['A', 'B', 'C', 'D'].map(id => ({ id, text: `Explore together ${id}`, financeDelta: id === 'A' ? 1 : 0, maritalDelta: 0 })), isExtremeEvent: false };
  let result: Record<string, unknown> = kind === 'initial' ? { player: { gender: 'female', age: 30 }, child: { name: 'Hana', gender: 'female', age: 1, haircolor: 'black', race: 'asianPeople' }, playerDescription: 'A fictional single mother and nurse in Osaka.', childDescription: 'Hana is deaf and loves astronomy.', finance: 5, marital: 5, isSingleParent: true }
    : kind === 'outcome' ? { outcome: 'Hana explores astronomy with your support and signs an excited thank you.', nextQuestion: question }
      : kind === 'ending' ? { child_status_at_18: 'Hana is an aspiring astronomer.', parent_evaluation: 'You made room for curiosity and independence.', future_outlook: 'She plans to study astronomy and advocate for accessible science.', story_style: 'watercolor' } : question;
  if (faults && kind === 'outcome' && [1, 7, 8].includes(++outcomeFixtureCalls)) result = { outcome: 'A deliberately invalid fixture.', nextQuestion: { question: 'Invalid options', options: [0, 1, 0, 1] } };
  if (faults && kind === 'ending' && ++endingFixtureCalls <= 2) result = { incomplete: true };
  const content = JSON.stringify(result);
  if (request.body.streaming) {
    res.setHeader('Content-Type', 'text/event-stream');
    for (const part of content.match(/.{1,13}/gs) || []) res.write(`data:${JSON.stringify({ choices: [{ delta: { content: part }, finish_reason: null }] })}\r\n\r\n`);
    res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`);
  } else res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as { port: number }).port;
const browser = await chromium.launch({ headless: true });
const output = 'scripts/eval-output'; fs.mkdirSync(output, { recursive: true });
const snapshot = (page: Page) => page.evaluate(async () => {
  const { default: store } = await import('/src/stores/useGameStore.ts');
  const { child, player, gamePhase, currentQuestion, finance, marital, isSingleParent, history, error, endingSummaryText } = store.getState();
  return { child, player, gamePhase, currentQuestion, finance, marital, isSingleParent, history, error, endingSummaryText };
});
const waitPhase = async (page: Page, phases: string[]) => {
  await page.evaluate(async () => { window.__babySimTestStore ||= (await import('/src/stores/useGameStore.ts')).default; });
  await page.waitForFunction(phases => phases.includes(window.__babySimTestStore.getState().gamePhase), phases, { timeout: 90_000 });
};
async function journey(language: string) {
  const context = await browser.newContext({ locale: language, viewport: { width: 390, height: 844 } });
  const errors: string[] = [], steps: unknown[] = [];
  const firstCall = modelCalls, firstMetric = requestMetrics.length, firstTransport = transports.length;
  const phases: string[] = [], consoleErrors: string[] = [];
  let retries = 0;
  const anonId = `anon_${randomUUID()}`;
  if (db) await db.query('insert into credits_shadow(anon_id,credits) values($1,5)', [anonId]);
  await context.addInitScript(({ language, anonId }) => { localStorage.setItem('i18nextLng', language); localStorage.setItem('baby-simulator-anon-id', anonId); }, { language, anonId });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.text().startsWith('[journey-state]')) phases.push(message.text()); if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await page.route('**/_vercel/**', route => route.fulfill({ status: 204 }));
  const copy = JSON.parse(fs.readFileSync(`src/i18n/locales/${language}.json`, 'utf8'));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.evaluate(async () => { const { default: store } = await import('/src/stores/useGameStore.ts'); store.subscribe(state => console.log('[journey-state]', state.gamePhase, state.child?.age)); });
  if (premium) await page.getByRole('button', { name: copy.gameStyle.ultra, exact: true }).click();
  await page.locator('textarea').first().fill('A fictional single mother named Mei, age 30, is a nurse in Osaka. Her daughter Hana is deaf and loves astronomy. Preserve these facts throughout the story.');
  await page.getByRole('button', { name: copy.actions.startGame, exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await waitPhase(page, ['feedback', 'initialization_failed']);
  const initial = await snapshot(page); console.log(JSON.stringify({ checkpoint: 'initial', language, modelCalls, phase: initial.gamePhase })); assert.equal(initial.gamePhase, 'feedback', initial.error || 'Initialization failed');
  assert.equal(initial.child?.name, 'Hana'); assert.equal(initial.isSingleParent, true);
  // Use the same visible continue control throughout the game.
  const continueButton = () => page.locator('button.continue-button').last();
  await continueButton().click();
  await waitPhase(page, ['playing']);
  assert.equal((await snapshot(page)).child?.age, 1, 'The opening must not skip age one');
  if (process.env.BABYSIM_TEST_OPENING_ONLY === '1') { await context.close(); return; }
  for (let age = 1; age <= 17; age++) {
    const before = await snapshot(page);
    assert.equal(before.child?.age, age); assert.equal(before.currentQuestion?.options.length, 4);
    assert.equal(new Set(before.currentQuestion!.options.map(option => option.id)).size, 4);
    assert.ok(before.currentQuestion!.options.every(option => option.maritalDelta === 0), 'Single-parent choices must not affect a partner');
    const selected = before.currentQuestion!.options[(age - 1) % 4];
    await page.getByRole('button').filter({ hasText: selected.text }).first().evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await waitPhase(page, ['feedback', 'playing']);
    let after = await snapshot(page);
    if (after.gamePhase === 'playing') {
      fs.writeFileSync(`${output}/journey-failure-${language}.json`, JSON.stringify({ age, before, after, consoleErrors, transports: transports.slice(firstTransport) }, null, 2));
      assert.equal(after.finance, before.finance, 'A failed choice must not change stats');
      assert.equal(after.currentQuestion?.id, before.currentQuestion?.id);
      retries++;
      if (faults) {
        await page.reload();
        await page.getByRole('button', { name: copy.actions.continueGame, exact: true }).click();
        await waitPhase(page, ['playing']);
        assert.equal((await snapshot(page)).finance, before.finance);
      }
      console.log(JSON.stringify({ checkpoint: 'retry', language, age, error: after.error, consoleErrors: consoleErrors.slice(-3).map(text => text.slice(0, 180)) }));
      await page.getByRole('button').filter({ hasText: selected.text }).first().click();
      await waitPhase(page, ['feedback', 'playing']);
      after = await snapshot(page);
    }
    assert.equal(after.gamePhase, 'feedback', after.error || 'Choice failed');
    assert.equal(after.history.filter(entry => entry.age === age).length, 1);
    assert.equal(after.marital, before.marital);
    steps.push({ age, question: before.currentQuestion, choice: selected, outcome: after.history.find(entry => entry.age === age)?.outcome, finance: after.finance, marital: after.marital });
    fs.writeFileSync(`${output}/journey-${live ? 'live' : 'fixture'}-${language}-partial.json`, JSON.stringify({ language, live, initial, steps, phases, errors }, null, 2));
    console.log(JSON.stringify({ checkpoint: 'choice', language, age, finance: after.finance, modelCalls: modelCalls - firstCall }));
    if (age === 7) {
      await page.reload(); await page.getByRole('button', { name: copy.actions.continueGame, exact: true }).click();
      await waitPhase(page, ['feedback']);
      assert.equal((await snapshot(page)).child?.age, 7);
    }
    await continueButton().click();
    await waitPhase(page, age === 17 ? ['summary', 'feedback'] : ['playing']);
  }
  let ending = await snapshot(page);
  if (faults && ending.gamePhase === 'feedback') {
    assert.equal(ending.child?.age, 17, 'A failed ending must not advance the saved age');
    retries++;
    await continueButton().click(); await waitPhase(page, ['summary', 'feedback']);
    ending = await snapshot(page);
  }
  assert.equal(ending.gamePhase, 'summary', ending.error || 'Ending failed'); assert.equal(ending.child?.age, 18);
  assert.equal(ending.history.length, 17); assert.ok(ending.endingSummaryText && ending.endingSummaryText.length > 100);
  assert.doesNotMatch(ending.endingSummaryText!, /undefined|\[object Object\]/);
  await page.reload(); await waitPhase(page, ['summary']);
  assert.equal((await snapshot(page)).endingSummaryText, ending.endingSummaryText);
  const metrics = requestMetrics.slice(firstMetric);
  assert.ok(metrics.every(metric => metric.customized), 'Custom requirements must remain present after a refresh');
  if (!live) assert.equal(modelCalls - firstCall, faults ? 25 : 20, 'Only bounded retries may add generation requests');
  let billing;
  if (db) {
    const jobs = (await db.query<{ status: string }>('select status from generation_jobs where owner_value = $1', [anonId])).rows;
    const remaining = Number((await db.query<{ credits: string }>('select credits::text from credits_shadow where anon_id = $1', [anonId])).rows[0].credits);
    assert.ok(jobs.every(job => job.status !== 'reserved'));
    assert.equal(remaining, Math.round((5 - jobs.filter(job => job.status === 'succeeded').length * 0.05) * 100) / 100);
    billing = { remaining, succeeded: jobs.filter(job => job.status === 'succeeded').length, refunded: jobs.filter(job => job.status === 'failed').length };
  }
  fs.writeFileSync(`${output}/journey-${live ? 'live' : 'fixture'}${premium ? '-premium' : ''}-${language}.json`, JSON.stringify({ language, live, premium, billing, initial, steps, ending, errors, metrics, retries, transports: transports.slice(firstTransport) }, null, 2));
  await page.screenshot({ path: `/tmp/babysim-browser-checks/ending-${language}.png`, fullPage: true });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ language, live, premium, billing, ages: steps.length, ending: ending.gamePhase, retries, faults, pageErrors: errors.length, modelCalls }));
  await context.close();
}
try {
  for (const language of (process.env.BABYSIM_TEST_LANGUAGES || 'en,zh,ja,es').split(',')) await journey(language);
} finally { await browser.close(); if (db) await db.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
