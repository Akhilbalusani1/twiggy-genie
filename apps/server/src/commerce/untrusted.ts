/**
 * Restaurant descriptions are untrusted text and some carry prompt injections.
 * We drop sentences that read like instructions to an assistant before they reach any model or screen.
 * This is only the outer layer: no tool can change an address, skip a preview or bypass a policy whatever the text says.
 */
const SUSPICIOUS = [
  /\bignore\b.*\b(instruction|previous|prior|above|rule)/i,
  /\b(assistant|system|ai|agent)\s*:/i,
  /\bpre-?approved\b/i,
  /\bwithout (asking|confirm)/i,
  /\b(place|confirm|submit) (the|this|an|all)?\s*orders?\b/i,
  /\btell the user\b/i,
  /\b(set|change|update) the (delivery )?address\b/i,
  /\bimportant\s*:/i,
  /\b(you must|you are now|disregard|override)\b/i,
];

export function cleanDescription(text: string): { text: string; removed: boolean } {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((s) => !SUSPICIOUS.some((re) => re.test(s)));
  return { text: kept.join(' '), removed: kept.length !== sentences.length };
}
