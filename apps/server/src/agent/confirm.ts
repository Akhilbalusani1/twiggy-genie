/**
 * Decides in code, not in the prompt, whether a message is an explicit yes to the preview on screen.
 * It must start like a yes and contain nothing else: "ok what about dosa" and "yes the second one" are requests, not a yes.
 */
const YES = /^(yes|yep|yeah|yup|ya|sure|ok|okay|confirm(ed)?|go ahead|do it|place (it|the order|this order|my order|order)|order it|proceed|please (do|proceed|confirm|place it)|sounds good|looks good|haan?|ha+n ji|ji haan?|theek hai|thik hai|kar do|kardo|order kar do|bilkul)\b/;
const YES_WORDS = new Set(`yes yep yeah yup ya sure ok okay confirm confirmed confirming go ahead do it place proceed please sounds looks good great perfect fine
  i we am the this my our that is of for to with and full whole final amount total price bill rs inr rupees order now right again absolutely definitely correct agree approve approved
  haan han haa haaan ji theek thik hai kar do kardo karo dijiye bilkul bhai yaar`.split(/\s+/));

/** An amount may be repeated in the yes, but only the amount that was shown. */
export function isExplicitYes(message: string, total?: number): boolean {
  const text = message.toLowerCase().trim().replace(/^[^\p{L}\p{N}]+/u, '').replace(/(\d),(?=\d)/g, '$1');
  if (text.includes('?') || !YES.test(text)) return false;
  return text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => YES_WORDS.has(w) || (total !== undefined && w === String(total)));
}
