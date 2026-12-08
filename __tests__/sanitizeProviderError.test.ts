import {sanitizeProviderError} from '../src/ui/sanitizeProviderError';
import {ProviderStopError} from '../src/providers/stopReason';

describe('sanitizeProviderError', () => {
  it('maps an "aborted" error to a timeout-friendly message', () => {
    expect(sanitizeProviderError(new Error('aborted'))).toBe(
      'Request timed out. Please try again.',
    );
  });

  it('preserves provider + status for HTTP errors and drops the body', () => {
    expect(
      sanitizeProviderError(
        new Error('anthropic: HTTP 401 — {"error":"invalid api key"}'),
      ),
    ).toBe('anthropic: HTTP 401');
  });

  it('tells the user to pick an image model when a text-only one gets the page', () => {
    // Exact body OpenRouter returned live for deepseek/deepseek-chat.
    expect(
      sanitizeProviderError(
        new Error(
          'openrouter: HTTP 404 — {"error":{"message":"No endpoints found that support image input","code":404}}',
        ),
      ),
    ).toBe(
      "openrouter: HTTP 404 — this model can't read images. Choose one that accepts image input.",
    );
  });

  // Bodies are Venice's documented messages (docs.venice.ai/api-reference/error-codes).
  it.each([
    [
      402,
      'Insufficient USD or Diem balance to complete request. Visit https://venice.ai/settings/api to add credits.',
      'out of credits. Add credits at venice.ai/settings/api.',
    ],
    [
      402,
      'API key USD spend limit exceeded. Your account may still have USD balance, but this API key has reached its configured USD spending limit.',
      'this API key hit its spend limit. Raise it in your Venice API settings.',
    ],
    [
      402,
      'API key DIEM spend limit exceeded. Your account may still have DIEM balance, but this API key has reached its configured DIEM spending limit.',
      'this API key hit its spend limit. Raise it in your Venice API settings.',
    ],
    [
      401,
      'This model is only available to Pro users',
      'this model needs a Venice Pro subscription.',
    ],
    [
      400,
      "Your request exceeds the model's maximum context. Please reduce your prompt or completion length.",
      'this conversation is too long. Start a new chat.',
    ],
  ])('venice HTTP %i explains what to do', (status, message, hint) => {
    expect(
      sanitizeProviderError(
        new Error(`venice: HTTP ${status} — ${JSON.stringify({error: message})}`),
      ),
    ).toBe(`venice: HTTP ${status} — ${hint}`);
  });

  it('keeps other 404s to provider + status', () => {
    expect(
      sanitizeProviderError(
        new Error('openrouter: HTTP 404 — {"error":{"message":"Not found"}}'),
      ),
    ).toBe('openrouter: HTTP 404');
  });

  it('handles HTTP errors without a body suffix', () => {
    expect(sanitizeProviderError(new Error('openai: HTTP 500'))).toBe(
      'openai: HTTP 500',
    );
  });

  it('falls back to a generic summary for unknown shapes', () => {
    expect(sanitizeProviderError(new Error('weird thing happened'))).toBe(
      'Provider request failed.',
    );
  });

  it('handles non-Error rejections', () => {
    expect(sanitizeProviderError('plain string')).toBe(
      'Provider request failed.',
    );
  });
});

describe('sanitizeProviderError — ProviderStopError', () => {
  it.each([
    ['truncated', /cut off/i],
    ['refused', /declined/i],
    ['context_overflow', /new chat/i],
    ['complete', /empty reply/i],
    ['unknown', /empty reply/i],
  ] as const)('%s produces its own message', (reason, pattern) => {
    expect(sanitizeProviderError(new ProviderStopError(reason))).toMatch(
      pattern,
    );
  });

  it('never falls through to the generic failure text', () => {
    // The bug this guards: sanitizeProviderError returns
    // "Provider request failed." for anything it does not recognise,
    // which would make all four stop reasons read identically.
    const reasons = [
      'truncated',
      'refused',
      'context_overflow',
      'complete',
      'unknown',
    ] as const;
    for (const r of reasons) {
      expect(sanitizeProviderError(new ProviderStopError(r))).not.toBe(
        'Provider request failed.',
      );
    }
  });

  it('keeps the three actionable reasons pairwise distinct', () => {
    const distinct = [
      sanitizeProviderError(new ProviderStopError('truncated')),
      sanitizeProviderError(new ProviderStopError('refused')),
      sanitizeProviderError(new ProviderStopError('context_overflow')),
    ];
    expect(new Set(distinct).size).toBe(3);
  });

  it('still sanitises ordinary errors unchanged', () => {
    expect(sanitizeProviderError(new Error('aborted'))).toMatch(/timed out/i);
    expect(sanitizeProviderError(new Error('openai: HTTP 429 — slow down'))).toBe(
      'openai: HTTP 429',
    );
    expect(sanitizeProviderError(new Error('socket hang up'))).toBe(
      'Provider request failed.',
    );
  });
});
