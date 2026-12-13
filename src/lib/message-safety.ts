// Scam warning for private messages (kites), ported from New Horizon's phone
// app. It runs in the browser only and never blocks a message: a match shows a
// short warning under a message someone else sent, so a member thinks twice
// before sending money, gift cards or account details.

const SCAM_PATTERNS: RegExp[] = [
  /\b(whats\s?app|telegram|signal|kik|snap(chat)?)\s+(me|only)\b/i,
  /\b(text|add|message|reach)\s+me\s+on\s+(whats\s?app|telegram|signal|kik|snap(chat)?)\b/i,
  /\bsend\s+(me\s+)?(money|cash|funds|a\s+gift\s*card|gift\s*cards?|crypto|bitcoin|btc|eth|usdt)\b/i,
  /\b(cash\s?app|venmo|zelle|paypal|western\s+union|money\s*gram)\s+me\b/i,
  /\b(gift\s*card|itunes\s+card|steam\s+card)s?\b.*\b(code|number|pin)s?\b/i,
  /\bclick\s+(here|this\s+link|the\s+link)\b/i,
  /\b(verif(y|ication)|processing|release|customs)\s+fee\b/i,
  /\binvest(ment)?\s+(opportunity|platform)\b.*\b(guaranteed|profit|returns?)\b/i,
  /\b(bank|account|routing)\s+(number|details|info)\b/i,
];

export const SCAM_WARNING =
  'This looks like a common scam. Never send money, gift cards or account details to someone you met online.';

export function looksLikeScam(text: unknown): boolean {
  const t = String(text ?? '');
  if (!t.trim()) return false;
  return SCAM_PATTERNS.some((p) => p.test(t));
}
