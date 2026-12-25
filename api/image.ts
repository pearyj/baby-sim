import net from 'node:net';
import { createGenerationTelemetry } from './generationTelemetry';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors, handlePreflight, rateLimit } from './_utils';
import { imageModel } from './models';
import { supabaseAdmin } from './supabaseAdmin';
import { BillingError, reserveGeneration, finishGeneration, walletBalance } from './generationBilling';
import { IMAGE_CREDIT_COST } from '../shared/economy';

// Node abandons each address after 250ms by default; the Beijing Ark host can take longer.
net.setDefaultAutoSelectFamilyAttemptTimeout(2_500);

export const config = { maxDuration: 120 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handlePreflight(req, res)) return;
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!rateLimit(req, res, 'image', 10)) return;
  const { prompt, size = '1024x1024' } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) {
    return res.status(400).json({ error: 'invalid_image_prompt' });
  }
  const apiKey = process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'image_service_unavailable' });
  const finalSize = ['1024x1024', '1920x640'].includes(size) ? size : '1024x1024';
  const model = imageModel();
  let job: Awaited<ReturnType<typeof reserveGeneration>> | undefined;
  let settled = false;
  const telemetry = createGenerationTelemetry('image', model);
  try {
    job = await reserveGeneration(req, IMAGE_CREDIT_COST, { kind: 'image', prompt, size: finalSize, model });
    if (job.replay) return res.status(200).json({ ...job.replay, remainingCredits: await walletBalance(req) });
    telemetry.attempt();
    const response = await fetch('https://ark.cn-beijing.volces.com/api/v3/images/generations', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, prompt, response_format: 'url', size: finalSize, watermark: true }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await response.json();
    if (!response.ok || !data.data?.[0]?.url) throw new Error('image_generation_failed');
    const imageResponse = await fetch(data.data[0].url, { signal: AbortSignal.timeout(30000) });
    if (!imageResponse.ok) throw new Error('image_download_failed');
    const image = await imageResponse.arrayBuffer();
    const signature = new Uint8Array(image, 0, Math.min(3, image.byteLength));
    const jpeg = signature[0] === 0xff && signature[1] === 0xd8;
    const storageKey = `images/${job.requestId}.${jpeg ? 'jpeg' : 'png'}`;
    const { error: uploadError } = await supabaseAdmin.storage.from('ending-cards').upload(storageKey, image, { contentType: jpeg ? 'image/jpeg' : 'image/png', upsert: true });
    if (uploadError) throw new Error('image_storage_failed');
    const { error: recordError } = await supabaseAdmin.from('ending_cards').upsert({
      id: job.requestId, image_path: storageKey, child_status_at_18: 'Generated portrait',
      parent_review: 'Generated during gameplay', outlook: 'Personalized portrait', share_ok: false,
    }, { onConflict: 'id' });
    if (recordError) throw new Error('image_storage_failed');
    const { data: urlData } = supabaseAdmin.storage.from('ending-cards').getPublicUrl(storageKey);
    const result = { success: true, imageUrl: urlData.publicUrl, provider: 'doubao', model, size: finalSize };
    await finishGeneration(job, true, result);
    settled = true;
    telemetry.success();
    return res.status(200).json({ ...result, remainingCredits: await walletBalance(req) });
  } catch (error) {
    console.error('Image generation failed:', error instanceof Error ? error.message : 'unknown_error');
    if (job && !job.replay && !settled) {
      try { await finishGeneration(job, false); }
      catch { return res.status(503).json({ error: 'credits_unavailable', requestId: job.requestId }); }
    }
    const status = error instanceof BillingError ? error.status : 502;
    const message = error instanceof BillingError ? error.message : 'image_generation_failed';
    return res.status(status).json({ success: false, error: message });
  } finally { telemetry.finish(); }
}
