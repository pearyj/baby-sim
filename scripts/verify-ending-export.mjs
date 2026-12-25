import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
const base = process.env.BABYSIM_TEST_URL || 'http://127.0.0.1:5174';
const ending = JSON.parse(fs.readFileSync('tests/fixtures/ending.json', 'utf8'));
const browser = await chromium.launch({ headless: true });
const imageUrl = 'https://images.example.test/ending.jpeg';
fs.mkdirSync('/tmp/babysim-browser-checks', { recursive: true });
try {
  for (const fail of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    await context.addInitScript(({ ending, imageUrl, fail }) => {
      localStorage.setItem('i18nextLng', 'en');
      localStorage.setItem('childSimGameState', JSON.stringify({ version: 1, data: {
        ...ending, player: { ...ending.player, description: 'A fictional nurse in Osaka.' }, child: { ...ending.child, description: 'Hana is deaf and loves astronomy.' }, currentYear: 18, activeQuestion: null, finance: 5, marital: 0, isSingleParent: true,
        showEndingSummary: true, isEnding: true, gamePhase: 'summary', generatedImages: [{ age: 18, imageUrl, imageKind: 'generated' }],
      } }));
      if (fail) HTMLCanvasElement.prototype.toBlob = function(callback) { queueMicrotask(() => callback(null)); };
    }, { ending, imageUrl, fail });
    await context.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
    await context.route('**/api/**', route => route.fulfill({ json: { success: true, credits: 0 } }));
    await context.route(imageUrl, route => {
      const portrait = '/tmp/babysim-portrait-evaluation/refined/doubao-seedream-5-0-flash-260915-actual-ending-square.jpeg';
      return fs.existsSync(portrait) ? route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(portrait) }) : route.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#d8ac85"/></svg>' });
    });
    const page = await context.newPage(); const errors = [], downloads = [];
    page.on('pageerror', error => errors.push(error.message)); page.on('download', download => downloads.push(download));
    await page.goto(base);
    const card = page.locator('[data-card-ref]'); await card.waitFor();
    await page.locator(`img[src="${imageUrl}"]`).first().evaluate(image => image.decode());
    const originalWidth = await card.evaluate(element => element.style.width);
    const button = page.getByRole('button', { name: 'Download as Image', exact: true }).first();
    let size;
    if (fail) {
      // Dispatched directly: the dev-only debug panel can sit over the button.
      await button.evaluate(element => element.click());
      const copy = JSON.parse(fs.readFileSync('src/i18n/locales/en.json', 'utf8'));
      await page.getByText(copy.messages.downloadError, { exact: true }).waitFor();
      assert.equal(downloads.length, 0);
    } else {
      const downloadEvent = page.waitForEvent('download', { timeout: 60000 });
      await button.evaluate(element => { element.click(); element.click(); });
      const download = await downloadEvent;
      const file = '/tmp/babysim-browser-checks/ending-export.png'; await download.saveAs(file);
      const bytes = fs.readFileSync(file); size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length };
      assert.ok(size.width >= 1080 && size.width <= 2160); assert.ok(size.width * size.height <= 12_000_000);
      assert.equal(downloads.length, 1);
    }
    assert.equal(await card.evaluate(element => element.style.width), originalWidth);
    assert.equal(await button.isVisible(), true); assert.deepEqual(errors, []);
    console.log(JSON.stringify({ scenario: 'ending-export', simulatedEncodingFailure: fail, downloads: downloads.length, size, pageErrors: errors.length }));
    await context.close();
  }
} finally { await browser.close(); }
