export function extractEndingSections(summary: string, template: string) {
  const headings = template.match(/\*\*[^*]+\*\*/g) || [];
  const clean = summary.replace(/<!--[\s\S]*?-->/g, '');
  const section = (index: number) => {
    const heading = headings[index];
    if (!heading) return '';
    const start = clean.indexOf(heading);
    if (start < 0) return '';
    const next = headings[index + 1];
    const end = next ? clean.indexOf(next, start + heading.length) : -1;
    return clean.slice(start + heading.length, end < 0 ? undefined : end).trim();
  };
  return { childStatus: section(0), parentEvaluation: section(1), futureOutlook: section(2) };
}
