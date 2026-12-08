// User-facing sanitization for provider errors.
//
// Raw error messages from a ProviderClient include the upstream HTTP
// body text (formatted by src/providers/_http.ts) or low-level
// network errors. Surfacing those verbatim in a chat bubble leaks
// implementation detail and can include API request ids the user
// has no use for. The detailed text remains in console.log; the UI
// gets a short, recognisable summary.

import {
  ProviderStopError,
  stopReasonMessage,
} from '../providers/stopReason';

// OpenRouter's reply when the chosen model is text-only and the request
// carries the page image. Image-capable is decided by provider id, so
// on a router this is the one way a model choice can break a send —
// the bare status alone doesn't tell the user what to change.
// The rest are Venice's documented error bodies, each with a fix the
// user can act on that the bare status doesn't convey.
const BODY_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /support image input/i,
    "this model can't read images. Choose one that accepts image input.",
  ],
  [
    /insufficient usd or diem balance/i,
    'out of credits. Add credits at venice.ai/settings/api.',
  ],
  [
    /api key (usd|diem) spend limit exceeded/i,
    'this API key hit its spend limit. Raise it in your Venice API settings.',
  ],
  [
    /only available to pro users/i,
    'this model needs a Venice Pro subscription.',
  ],
  [
    /exceeds the model's maximum context/i,
    'this conversation is too long. Start a new chat.',
  ],
];

export const sanitizeProviderError = (err: unknown): string => {
  // Checked first: a ProviderStopError carries a specific reason, and
  // falling through to the generic branches below would erase it.
  if (err instanceof ProviderStopError) {
    return stopReasonMessage(err.stopReason);
  }
  const raw = err instanceof Error ? err.message : String(err);
  if (/aborted/i.test(raw)) {
    return 'Request timed out. Please try again.';
  }
  const httpMatch = raw.match(/^([a-zA-Z][a-zA-Z0-9_-]*):\s*HTTP\s+(\d+)/);
  if (httpMatch) {
    const summary = `${httpMatch[1]}: HTTP ${httpMatch[2]}`;
    const hint = BODY_HINTS.find(([re]) => re.test(raw))?.[1];
    return hint ? `${summary} — ${hint}` : summary;
  }
  return 'Provider request failed.';
};
