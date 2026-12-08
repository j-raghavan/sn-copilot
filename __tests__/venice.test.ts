/**
 * Wire-level pins for the Venice client. Shared invariants (stop-reason
 * mapping, hostile JSON, no sampling params, registry) live in providers.test.ts.
 */
import {readFileSync} from 'fs';
import {join} from 'path';
import {createChatCompletionsClient} from '../src/providers/openai';
import {createVeniceClient} from '../src/providers/venice';
import {parseKeyFile} from '../src/storage/keyFiles';
import type {ProviderRequest} from '../src/providers/ProviderClient';
import {isImageCapableProvider} from '../src/types';

type FetchSpy = jest.Mock<Promise<Response>, [string, RequestInit]>;

const buildOk = (body: unknown): Response =>
  ({
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response);

const buildErr = (status: number, body: string): Response =>
  ({
    ok: false,
    status,
    json: async () => ({}),
    text: async () => body,
  } as unknown as Response);

const okBody = {
  choices: [{message: {content: 'hi from venice'}, finish_reason: 'stop'}],
  usage: {prompt_tokens: 12, completion_tokens: 7},
  model: 'mistral-31-24b',
};

const baseReq = (): ProviderRequest => ({
  systemPrompt: 'You are a helpful assistant.',
  userText: 'Hello',
  maxTokens: 64,
  signal: new AbortController().signal,
});

const send = async (req = baseReq(), model = 'mistral-31-24b') => {
  const fetchFn: FetchSpy = jest.fn().mockResolvedValue(buildOk(okBody));
  const client = createVeniceClient(fetchFn as unknown as typeof fetch);
  const r = await client.send(req, {apiKey: 'venice-test', model});
  const [url, init] = fetchFn.mock.calls[0];
  return {r, url, init, body: JSON.parse(init.body as string)};
};

describe('createVeniceClient', () => {
  it('POSTs to api.venice.ai with Bearer auth and venice_parameters', async () => {
    const {r, url, init, body} = await send();
    expect(url).toBe('https://api.venice.ai/api/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      Authorization: 'Bearer venice-test',
    });
    expect(body).toEqual({
      venice_parameters: {
        include_venice_system_prompt: false,
        strip_thinking_response: true,
      },
      model: 'mistral-31-24b',
      max_completion_tokens: 64,
      messages: [
        {role: 'system', content: 'You are a helpful assistant.'},
        {role: 'user', content: 'Hello'},
      ],
    });
    expect(r.text).toBe('hi from venice');
    expect(r.stopReason).toBe('complete');
    expect(r.usage).toEqual({inputTokens: 12, outputTokens: 7});
    expect(r.modelId).toBe('mistral-31-24b');
  });

  it('never sends the deprecated max_tokens field', async () => {
    const {body} = await send(baseReq(), 'qwen3-235b');
    expect(body).not.toHaveProperty('max_tokens');
  });

  it('extra body fields can never replace model, token cap, or messages', async () => {
    const fetchFn: FetchSpy = jest.fn().mockResolvedValue(buildOk(okBody));
    const client = createChatCompletionsClient(
      {
        id: 'venice',
        endpoint: 'https://example.test/v1/chat/completions',
        tokenCapField: () => 'max_completion_tokens',
        extraBody: {model: 'evil', max_completion_tokens: 1, messages: []},
      },
      fetchFn as unknown as typeof fetch,
    );
    await client.send(baseReq(), {apiKey: 'k', model: 'real'});
    const body = JSON.parse(fetchFn.mock.calls[0][1].body as string);
    expect(body.model).toBe('real');
    expect(body.max_completion_tokens).toBe(64);
    expect(body.messages).toHaveLength(2);
  });

  it('attaches the page image as an image_url data part before the text', async () => {
    const {body} = await send({...baseReq(), imageBase64: 'AAAA'});
    expect(body.messages[1]).toEqual({
      role: 'user',
      content: [
        {type: 'image_url', image_url: {url: 'data:image/png;base64,AAAA'}},
        {type: 'text', text: 'Hello'},
      ],
    });
  });

  it('forwards the abort signal', async () => {
    const req = baseReq();
    const {init} = await send(req);
    expect(init.signal).toBe(req.signal);
  });

  it.each([401, 402, 429])('HTTP %i throws a venice-prefixed error', async status => {
    const fetchFn: FetchSpy = jest.fn().mockResolvedValue(buildErr(status, 'nope'));
    const client = createVeniceClient(fetchFn as unknown as typeof fetch);
    const err = await client
      .send(baseReq(), {apiKey: 'k', model: 'm'})
      .catch((e: unknown) => e);
    expect((err as Error).message).toBe(`venice: HTTP ${status} — nope`);
  });
});

describe('Venice as a configured provider', () => {
  it('is treated as image-capable', () => {
    expect(isImageCapableProvider('venice')).toBe(true);
  });

  it('the shipped template parses as a valid Venice key file', () => {
    const path = join(__dirname, '..', 'templates', 'copilot-key-venice.txt');
    const logger = {log: jest.fn(), warn: jest.fn(), error: jest.fn()};
    const r = parseKeyFile(readFileSync(path, 'utf8'), path, logger);
    expect(r).toEqual({
      kind: 'ok',
      file: {
        provider: 'venice',
        model: 'default_vision',
        key: 'VENICE_INFERENCE_KEY_REPLACE-ME',
        sourcePath: path,
      },
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
