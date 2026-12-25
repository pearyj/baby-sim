/** A coarse reason that is safe to log: never prompts or raw error text. */
export function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = message.match(/\b([45]\d\d)\b/)?.[1];
  if (status) return `http_${status}`;
  if (/abort|timed? ?out/i.test(message)) return 'timeout';
  if (/failed to fetch|network|load failed/i.test(message)) return 'network';
  if (/invalid|json|parse|format/i.test(message)) return 'invalid_reply';
  return 'other';
}
