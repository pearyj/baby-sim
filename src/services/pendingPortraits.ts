export interface PendingPortrait { prompt: string; requestId: string; createdAt: number }
const STORAGE_KEY = 'babysim-pending-portraits-v1';
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

export class PendingPortraits {
  private entries = new Map<string, PendingPortrait>();
  constructor(privateStorage?: Pick<Storage, 'getItem' | 'setItem'>) {
    this.storage = privateStorage;
    try {
      const saved: unknown = JSON.parse(this.storage?.getItem(STORAGE_KEY) || '[]');
      if (Array.isArray(saved)) for (const entry of saved.slice(-10)) {
        if (!Array.isArray(entry) || entry.length !== 2) continue;
        const [key, value] = entry;
        if (typeof key !== 'string' || key.length > 200 || !value || typeof value !== 'object') continue;
        if (typeof value.prompt !== 'string' || !value.prompt.trim() || value.prompt.length > 12_000 ||
          typeof value.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.requestId) ||
          !Number.isFinite(value.createdAt) || Date.now() - value.createdAt > MAX_AGE || value.createdAt > Date.now()) continue;
        this.entries.set(key, value);
      }
    } catch { /* Disabled storage or corrupt local data must not block a purchase. */ }
  }
  private storage?: Pick<Storage, 'getItem' | 'setItem'>;
  get(key: string) {
    const value = this.entries.get(key);
    if (value && Date.now() - value.createdAt <= MAX_AGE) return value;
    this.delete(key);
  }
  set(key: string, value: PendingPortrait) {
    this.entries.delete(key);
    if (this.entries.size >= 10) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, value); this.save();
  }
  delete(key: string) { this.entries.delete(key); this.save(); }
  private save() {
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify([...this.entries])); } catch { /* Retain in-memory recovery when storage is full. */ }
  }
}
