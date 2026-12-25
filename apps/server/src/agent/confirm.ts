/**
 * Decides in code, not in the prompt, whether a message is an explicit yes to the preview on screen.
 * Anything with a change, a question or a doubt in it is not a yes.
 */
const YES = /^(yes|yep|yeah|yup|ya|sure|ok|okay|confirm(ed)?|go ahead|do it|place (it|the order|my order|order)|order it|proceed|please (do|proceed|confirm|place it)|sounds good|looks good|haan?|ha+n ji|ji haan?|theek hai|thik hai|kar do|kardo|order kar do|bilkul|done)\b/i;
const NOT_YES = /\b(no|not|don'?t|dont|wait|stop|but|instead|change|swap|remove|add|make it|cancel|without|later|before|only if|unless|nahi|nahin|mat|ruko|lekin|less|more|another|different)\b|\?/i;

export function isExplicitYes(message: string): boolean {
  const text = message.trim().replace(/^[^\p{L}\p{N}]+/u, '');
  return text.length <= 140 && YES.test(text) && !NOT_YES.test(text);
}
