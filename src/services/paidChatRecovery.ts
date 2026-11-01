import type { ChatMessage } from '../../shared/chatMessages';

interface Ticket { key: string; requestId: string; createdAt: number }
const STORAGE_KEY = 'babysim-pending-paid-chats-v1';
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const valid = (entry: Ticket) => typeof entry.key === 'string' && /^[a-f0-9]{64}$/.test(entry.key) &&
  typeof entry.requestId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(entry.requestId) &&
  Number.isFinite(entry.createdAt) && entry.createdAt <= Date.now() && Date.now() - entry.createdAt < MAX_AGE;

// Keep only opaque hashes and request IDs, never the paid story or email. A
// manual retry after a disconnect can recover its paid server result on reload.
export class PaidChatRecovery {
  private entries = new Map<string, Ticket>();
  private storage?: Pick<Storage, 'getItem' | 'setItem'>;
  constructor(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    this.storage = storage;
    try {
      const saved: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) || '[]');
      if (Array.isArray(saved)) for (const item of saved.slice(-32)) {
        if (item && typeof item === 'object' && valid(item)) this.entries.set(item.key, item);
      }
    } catch { /* Storage is optional; in-memory recovery still works. */ }
  }
  async begin(owner: { anonId: string; email?: string }, provider: string, messages: ChatMessage[]): Promise<Ticket> {
    const identity = JSON.stringify({ anonId: owner.anonId, email: owner.email?.trim().toLowerCase() || '', provider, messages });
    const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)))].map(value => value.toString(16).padStart(2, '0')).join('');
    const existing = this.entries.get(key);
    if (existing && valid(existing)) return existing;
    const ticket = { key, requestId: crypto.randomUUID(), createdAt: Date.now() };
    this.entries.delete(key);
    if (this.entries.size >= 32) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, ticket); this.save();
    return ticket;
  }
  complete(ticket: Ticket) {
    if (this.entries.get(ticket.key)?.requestId !== ticket.requestId) return;
    this.entries.delete(ticket.key); this.save();
  }
  rejectResponse(ticket: Ticket, status: number, response: unknown) {
    const code = response && typeof response === 'object' && 'error' in response ? response.error : undefined;
    if (code === 'generation_in_progress' || code === 'credits_unavailable' || status === 429) return;
    // These API responses are emitted only before charging or after a confirmed
    // refund. Unknown gateway/server failures remain recoverable with the same ID.
    if ((status >= 400 && status < 500) || code === 'Internal server error' ||
      (typeof code === 'string' && code.startsWith('Failed request to '))) this.complete(ticket);
  }
  private save() {
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify([...this.entries.values()])); } catch { /* Keep the in-memory ticket. */ }
  }
}
let storage: Storage | undefined;
try { storage = globalThis.localStorage; } catch { /* Disabled browser storage. */ }
export const paidChatRecovery = new PaidChatRecovery(storage);
