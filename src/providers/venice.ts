/**
 * Venice client — OpenAI Chat Completions wire format.
 *
 * Endpoint: POST https://api.venice.ai/api/v1/chat/completions
 * Auth:     Authorization: Bearer <key>
 *
 * Venice prepends its own system prompt unless told not to, which
 * fights our prompts (grill's "strict JSON only" in particular).
 * Reasoning models may inline <think> blocks into content; stripping
 * them keeps the reply (and grill's JSON parse) clean.
 */

import {createChatCompletionsClient} from './openai';
import type {ProviderClient} from './ProviderClient';

const ENDPOINT = 'https://api.venice.ai/api/v1/chat/completions';

const VENICE_PARAMETERS = {
  include_venice_system_prompt: false,
  strip_thinking_response: true,
};

export const createVeniceClient = (
  fetchFn: typeof fetch = globalThis.fetch,
): ProviderClient =>
  createChatCompletionsClient(
    {
      id: 'venice',
      endpoint: ENDPOINT,
      tokenCapField: () => 'max_completion_tokens',
      extraBody: {venice_parameters: VENICE_PARAMETERS},
    },
    fetchFn,
  );
