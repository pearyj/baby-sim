// Repair only known JSON syntax issues. Never invent a missing closing object or
// rewrite narrative strings to make a truncated generation look successful.
export function parseGameJson(content: string): Record<string, unknown> {
  if (typeof content !== 'string' || content.length > 100_000) throw new Error('invalid_generation');
  let output = '', inString = false, escaped = false, depth = 0, started = false;
  for (let index = 0; index < content.length; index++) {
    const char = content[index];
    if (!started) { if (char !== '{') continue; started = true; }
    if (inString) {
      if (escaped) { escaped = false; output += char; }
      else if (char === '\\') { escaped = true; output += char; }
      else if (char === '"') { inString = false; output += char; }
      else if (char.charCodeAt(0) < 32) output += JSON.stringify(char).slice(1, -1);
      else output += char;
      continue;
    }
    if (char === '"') inString = true;
    if (char === '{') depth++;
    if (char === '}') depth--;
    if (char === '+' && /[0-9]/.test(content[index + 1] || '')) continue;
    if (char === ',') {
      const next = content.slice(index + 1).match(/\S/)?.[0];
      if (next === '}' || next === ']') continue;
    }
    output += char;
    if (depth === 0) {
      const result: unknown = JSON.parse(output);
      if (!result || typeof result !== 'object' || Array.isArray(result) || !Object.keys(result).length) throw new Error('invalid_generation');
      return result as Record<string, unknown>;
    }
  }
  throw new Error('incomplete_generation');
}
