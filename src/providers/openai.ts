/**
 * OpenAI Chat Completions API client.
 *
 * Endpoint: POST https://api.openai.com/v1/chat/completions
 * Auth:     Authorization: Bearer <key>
 *
 * Token-cap parameter: legacy chat models (gpt-3.5, gpt-4, gpt-4o,
 * gpt-4o-mini) accept `max_tokens`. Newer reasoning + GPT-5 family
 * models (o1*, o3*, o4*, gpt-5*) REJECT `max_tokens` and require
 * `max_completion_tokens`. We pick the right field name at send
 * time based on the model id prefix — sending both fields makes
 * gpt-5 fail with a 400 ("unsupported parameter"), and sending only
 * `max_completion_tokens` makes legacy models fail too. So it has
 * to be one-or-the-other, chosen per call.
 *
 * The request/response handling lives in createChatCompletionsClient
 * so OpenAI-compatible gateways (OpenRouter) share it rather than
 * copying it: same body, same envelope, same coercions.
 */

import {
  finiteOr,
  finiteOrUndefined,
  mapChatCompletionsStopReason,
  throwHttpError,
} from './_http';
import type {
  ProviderClient,
  ProviderId,
  ProviderRequest,
  ProviderResponse,
} from './ProviderClient';

const ENDPOINT = 'https://api.openai.com/v1/chat/completions';

// Match OpenAI model ids that require `max_completion_tokens` instead
// of `max_tokens`. Covers:
//   - reasoning families:   o1*, o3*, o4*, o5* (e.g. o1-mini, o3-mini)
//   - GPT-5 generation:     gpt-5*, gpt-5-mini, gpt-5-nano
// Case-insensitive so user-supplied model ids with mixed casing work.
// Conservative: defaults to legacy max_tokens for anything that doesn't
// match — preserves compat with gpt-4o, gpt-4o-mini, gpt-4-turbo, etc.
const NEW_TOKEN_PARAM_RE = /^(o[1-9]|gpt-[5-9])/i;

export const usesMaxCompletionTokens = (model: string): boolean =>
  NEW_TOKEN_PARAM_RE.test(model);

// What differs between two Chat Completions endpoints that otherwise
// speak the same wire format.
export type ChatCompletionsConfig = {
  id: ProviderId;
  endpoint: string;
  // Field name for the output budget, chosen per model.
  tokenCapField: (model: string) => 'max_tokens' | 'max_completion_tokens';
  // Sent alongside auth + content-type, which are spread after these
  // and win on an exact-case key clash.
  extraHeaders?: Record<string, string>;
  // Provider-specific top-level fields; spread first so they can never
  // replace model, token cap, or messages.
  extraBody?: Record<string, unknown>;
};

export const createChatCompletionsClient = (
  config: ChatCompletionsConfig,
  fetchFn: typeof fetch,
): ProviderClient => ({
  id: config.id,
  async send(
    req: ProviderRequest,
    opts: {apiKey: string; model: string},
  ): Promise<ProviderResponse> {
    const start = Date.now();
    // OpenAI Chat Completions: when only text, content is a string;
    // when text+image, content becomes an array of typed parts. The
    // image is attached as a data: URL inside an image_url part.
    type Part =
      | {type: 'text'; text: string}
      | {type: 'image_url'; image_url: {url: string}};
    const userContent: string | Part[] = req.imageBase64
      ? [
          {
            type: 'image_url',
            image_url: {url: `data:image/png;base64,${req.imageBase64}`},
          },
          {type: 'text', text: req.userText},
        ]
      : req.userText;
    const tokenCap = {[config.tokenCapField(opts.model)]: req.maxTokens};
    // Prior turns slot between the system message and the current
    // user message, mirroring the transcript order the API expects.
    const history = (req.history ?? []).map(t => ({
      role: t.role,
      content: t.text,
    }));
    const body = {
      ...config.extraBody,
      model: opts.model,
      ...tokenCap,
      messages: [
        {role: 'system', content: req.systemPrompt},
        ...history,
        {role: 'user', content: userContent},
      ],
    };
    const res = await fetchFn(config.endpoint, {
      method: 'POST',
      signal: req.signal,
      headers: {
        ...config.extraHeaders,
        'content-type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      await throwHttpError(config.id, res);
    }
    const data = (await res.json()) as {
      choices?: Array<{
        message?: {content?: string};
        finish_reason?: string;
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        completion_tokens_details?: {reasoning_tokens?: number};
      };
      model?: string;
    };
    // Coerced, not trusted: a non-string `content` would make the
    // caller's text.trim() throw. anthropic.ts guards its blocks the
    // same way.
    const rawContent = data.choices?.[0]?.message?.content;
    const text = typeof rawContent === 'string' ? rawContent : '';
    return {
      text,
      stopReason: mapChatCompletionsStopReason(
        data.choices?.[0]?.finish_reason,
      ),
      usage: {
        // Reasoning tokens are billed as output and are drawn from the
        // same budget as the visible reply — surfacing them is how the
        // budget gets tuned from measurement rather than guesswork.
        reasoningTokens: finiteOrUndefined(
          data.usage?.completion_tokens_details?.reasoning_tokens,
        ),
        inputTokens: finiteOr(data.usage?.prompt_tokens, 0),
        outputTokens: finiteOr(data.usage?.completion_tokens, 0),
      },
      latencyMs: Date.now() - start,
      modelId: typeof data.model === 'string' ? data.model : opts.model,
    };
  },
});

export const createOpenAIClient = (
  fetchFn: typeof fetch = globalThis.fetch,
): ProviderClient =>
  createChatCompletionsClient(
    {
      id: 'openai',
      endpoint: ENDPOINT,
      tokenCapField: model =>
        usesMaxCompletionTokens(model) ? 'max_completion_tokens' : 'max_tokens',
    },
    fetchFn,
  );
