import { createHash } from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import { supabaseAdmin } from './supabaseAdmin';
import { walletOwner } from './walletAuth';

export class BillingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const creditsTable = () => {
  const table = process.env.CREDITS_TABLE || (process.env.VERCEL_ENV === 'production' ? 'credits' : 'credits_shadow');
  if (!['credits', 'credits_shadow'].includes(table)) throw new Error('invalid_credits_table');
  return table;
};
export async function walletBalance(req: VercelRequest) {
  const owner = walletOwner(req);
  const { data, error } = await supabaseAdmin.rpc('babysim_wallet_balance', { p_table: creditsTable(), p_owner_type: owner.type, p_owner: owner.value });
  if (error || data == null || !Number.isFinite(Number(data))) throw new BillingError(503, 'credits_unavailable');
  return Math.round(Number(data) * 100) / 100;
}
export async function reserveGeneration(req: VercelRequest, cost: number, operation: unknown) {
  let owner;
  try { owner = walletOwner(req); } catch { throw new BillingError(401, 'wallet_auth_required'); }
  const requestId = req.body?.requestId;
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new BillingError(400, 'request_id_required');
  }
  const table = creditsTable();
  if (owner.type === 'email') {
    // A payment may have started under this browser's private anonymous wallet
    // before its owner verified email. Preserve that request's original identity
    // for recovery instead of charging again under the recovered email wallet.
    const { data: existing, error } = await supabaseAdmin.from('generation_jobs')
      .select('owner_type,owner_value').eq('wallet_table', table).eq('request_id', requestId).maybeSingle();
    if (error) throw new BillingError(503, 'credits_unavailable');
    if (existing?.owner_type === 'anon_id' && typeof req.body?.anonId === 'string' && existing.owner_value === req.body.anonId) {
      owner = { type: 'anon_id', value: existing.owner_value };
    }
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(operation)).digest('hex');
  const { data, error } = await supabaseAdmin.rpc('babysim_reserve_generation', {
    p_table: table, p_owner_type: owner.type, p_owner: owner.value,
    p_id: requestId, p_hash: fingerprint, p_cost: cost,
  });
  if (error) { console.error('Generation reservation failed:', error.code); throw new BillingError(503, 'credits_unavailable'); }
  if (data.status === 'no_credits') throw new BillingError(402, 'no_credits');
  if (data.status === 'conflict') throw new BillingError(409, 'request_id_conflict');
  if (data.status === 'pending') throw new BillingError(409, 'generation_in_progress');
  if (data.status === 'failed') throw new BillingError(409, 'previous_generation_failed');
  if (!['reserved', 'succeeded'].includes(data.status)) throw new BillingError(503, 'credits_unavailable');
  return { table, requestId, replay: data.status === 'succeeded' ? data.result : undefined };
}
export async function finishGeneration(job: { table: string; requestId: string }, success: boolean, result: unknown = null) {
  const { error } = await supabaseAdmin.rpc('babysim_finish_generation', {
    p_table: job.table, p_id: job.requestId, p_success: success, p_result: result,
  });
  if (error) { console.error('Generation settlement failed:', error.code); throw new BillingError(503, 'credits_unavailable'); }
}
