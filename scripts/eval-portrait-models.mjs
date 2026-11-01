import fs from 'node:fs';
for (const name of ['.env.production', '.env.local', '.env']) {
  if (!fs.existsSync(name)) continue;
  for (const line of fs.readFileSync(name, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
}
const key = process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY;
if (!key) throw new Error('Volcengine key missing');
const productionPrompts = process.argv.includes('--production-prompts');
const argumentsModels = process.argv.slice(2).filter(value => value !== '--production-prompts');
const models = argumentsModels.length ? argumentsModels : ['doubao-seedream-4-0-250828','doubao-seedream-5-0-flash-260915','doubao-seedream-5-0-pro-260628'];
if (models.some(model => !/^[a-zA-Z0-9_-]{1,100}$/.test(model))) throw new Error('Invalid model ID');
let fixtures = [
  { id: 'childhood-wide', size: '1920x640', prompt: 'A warm watercolor family illustration, wide cinematic composition. A fictional Japanese mother, age 36, with short black hair and her 7-year-old daughter Hana, also with black hair, sit beside a small telescope on the balcony of a modest Osaka apartment. Hana is deaf and happily communicates with her mother in Japanese Sign Language; their faces and hands are clearly visible. Only two people. Cozy ordinary clothing, stars in the night sky, affectionate but natural expressions, coherent hands and anatomy. No writing, no captions.' },
  { id: 'ending-square', size: '1024x1024', prompt: 'A warm watercolor keepsake illustration. A fictional Japanese mother, age 47, with short black hair stands beside her 18-year-old daughter Hana, black shoulder-length hair, at the entrance to a university planetarium. Hana is deaf and uses sign language; she holds a small star chart without readable labels. The mother looks proud, the young woman looks curious and independent. Only two people, clearly an adult daughter and her older mother. Soft natural light, believable faces and hands, no text or captions.' },
];
if (productionPrompts) fixtures = JSON.parse(fs.readFileSync('scripts/eval-output/production-portrait-prompts.json', 'utf8'));
if (process.env.BABYSIM_PORTRAIT_FIXTURE) fixtures = fixtures.filter(fixture => fixture.id === process.env.BABYSIM_PORTRAIT_FIXTURE);
const runLabel = process.env.BABYSIM_PORTRAIT_RUN || '';
if (!/^[a-z0-9-]*$/.test(runLabel)) throw new Error('Invalid run label');
const outputFile = `scripts/eval-output/${productionPrompts ? 'production-' : ''}portrait-models-2026-11-01${runLabel ? `-${runLabel}` : ''}.json`;
const imageDirectory = `/tmp/babysim-portrait-evaluation${runLabel ? `/${runLabel}` : ''}`;
fs.mkdirSync(imageDirectory, { recursive: true }); fs.mkdirSync('scripts/eval-output', { recursive: true });
const records = [];
for (const fixture of fixtures) {
  // One request at a time keeps measured latency comparable under a small quota.
  for (const model of models) {
    const began = performance.now();
    try {
      const response = await fetch('https://ark.cn-beijing.volces.com/api/v3/images/generations', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, prompt: fixture.prompt, size: fixture.size, response_format: 'url', watermark: true }),
        signal: AbortSignal.timeout(90_000),
      });
      const data = await response.json();
      const record = { model, fixture: fixture.id, requestedSize: fixture.size, status: response.status, generationMs: Math.round(performance.now() - began), returnedSize: data.data?.[0]?.size, error: data.error?.code, errorMessage: data.error?.message?.slice(0, 250) };
      if (response.ok && data.data?.[0]?.url) {
        const image = await fetch(data.data[0].url, { signal: AbortSignal.timeout(20_000) });
        if (!image.ok) throw new Error(`image_download_${image.status}`);
        const bytes = Buffer.from(await image.arrayBuffer());
        const extension = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'png' : 'jpeg';
        record.imagePath = `${imageDirectory}/${model}-${fixture.id}.${extension}`;
        record.bytes = bytes.length; record.totalMs = Math.round(performance.now() - began);
        fs.writeFileSync(record.imagePath, bytes);
      }
      records.push(record); console.log(JSON.stringify(record));
    } catch (error) { const record = { model, fixture: fixture.id, error: error.name, generationMs: Math.round(performance.now() - began) }; records.push(record); console.log(JSON.stringify(record)); }
    fs.writeFileSync(outputFile, JSON.stringify({ fixtures, records }, null, 2));
  }
}
