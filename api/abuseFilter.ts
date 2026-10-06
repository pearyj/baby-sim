import crypto from 'crypto';

// Known scripted-abuse signatures observed in weekly reviews. Keep patterns
// narrow enough that legitimate prompts don't match — these all target
// multi-sentence templates that fired dozens of near-identical copies.
const BLOCK_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  // "William / mammy" child-abuse roleplay bot (~17+ copies / week).
  // Requires both names within ~400 chars; either name alone is allowed.
  { name: 'william_mammy', pattern: /\bwilliam\b[\s\S]{0,400}\bmammy\b|\bmammy\b[\s\S]{0,400}\bwilliam\b/i },
  // "DO NOT USE BACKSLASHES" explicit-content jailbreak template (~10 copies / week)
  { name: 'backslash_jailbreak', pattern: /do\s*not\s*use\s*backslashes/i },
];

export function matchBlockedPattern(text: unknown): string | null {
  if (typeof text !== 'string' || !text) return null;
  for (const { name, pattern } of BLOCK_PATTERNS) {
    if (pattern.test(text)) return name;
  }
  return null;
}

type DedupEntry = { count: number; firstSeen: number };
const dedup = new Map<string, DedupEntry>();
const DEDUP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const DEDUP_MAX = 3; // 4th identical submission within the window is blocked

export function isDuplicateAbuse(anonId: string, text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const normalized = text.trim().toLowerCase();
  if (normalized.length < 20) return false; // short prompts legitimately repeat
  const hash = crypto.createHash('sha256').update(normalized).digest('hex');
  const key = `${anonId}:${hash}`;
  const now = Date.now();
  const entry = dedup.get(key);
  if (!entry || now - entry.firstSeen > DEDUP_WINDOW_MS) {
    dedup.set(key, { count: 1, firstSeen: now });
    return false;
  }
  entry.count += 1;
  dedup.set(key, entry);
  return entry.count > DEDUP_MAX;
}

// Opportunistic pruning so the map doesn't grow unbounded on a warm instance.
const pruneTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of dedup) {
    if (now - v.firstSeen > DEDUP_WINDOW_MS) dedup.delete(k);
  }
}, 10 * 60 * 1000);
(pruneTimer as unknown as { unref?: () => void }).unref?.();
