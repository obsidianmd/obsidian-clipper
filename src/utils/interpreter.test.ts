// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	settings: { providers: [] as any[] },
}));

vi.mock('./storage-utils', () => ({
	get generalSettings() { return mocks.settings; },
	saveSettings: async () => {},
}));

const model = {
	id: 'm1',
	providerId: 'p1',
	providerModelId: 'mistral-small-latest',
	name: 'Test model',
	enabled: true,
};

const promptVariables = [{ key: 'prompt_1', prompt: 'Summarize this page' }];

function makeProvider(baseUrl: string, name = 'Custom') {
	return {
		id: 'p1',
		name,
		baseUrl,
		apiKey: 'test-key',
		apiKeyRequired: true,
	};
}

function stubFetch() {
	const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(
		JSON.stringify({
			choices: [{ message: { content: '{"prompts_responses":{"prompt_1":"ok"}}' }, finish_reason: 'stop' }],
		}),
		{ status: 200, headers: { 'Content-Type': 'application/json' } }
	));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

function sentHeaders(fetchMock: ReturnType<typeof stubFetch>): Record<string, string> {
	const call = fetchMock.mock.calls[0];
	if (!call || !call[1]) throw new Error('fetch was not called with request init');
	return call[1].headers as Record<string, string>;
}

async function loadModule() {
	vi.resetModules();
	return import('./interpreter');
}

beforeEach(() => {
	mocks.settings.providers = [];
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it('does not send OpenRouter attribution headers to custom OpenAI-compatible providers (#1028)', async () => {
	mocks.settings.providers = [makeProvider('https://api.mistral.ai/v1/chat/completions')];
	const fetchMock = stubFetch();
	const { sendToLLM } = await loadModule();

	await sendToLLM('context', 'content', promptVariables, model as any);

	const headers = sentHeaders(fetchMock);
	expect(headers['Authorization']).toBe('Bearer test-key');
	expect(headers['X-Title']).toBeUndefined();
	expect(headers['HTTP-Referer']).toBeUndefined();
});

it('sends OpenRouter attribution headers only to OpenRouter', async () => {
	mocks.settings.providers = [makeProvider('https://openrouter.ai/api/v1/chat/completions', 'OpenRouter')];
	const fetchMock = stubFetch();
	const { sendToLLM } = await loadModule();

	await sendToLLM('context', 'content', promptVariables, model as any);

	const headers = sentHeaders(fetchMock);
	expect(headers['Authorization']).toBe('Bearer test-key');
	expect(headers['X-Title']).toBe('Obsidian Web Clipper');
	expect(headers['HTTP-Referer']).toBe('https://obsidian.md/');
});
