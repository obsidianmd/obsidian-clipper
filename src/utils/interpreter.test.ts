// OpenRouter attribution headers must not be sent to other providers: APIs like
// Mistral reject them in the CORS preflight (issue #1028).
import { describe, test, expect, vi, afterEach } from 'vitest';
import { sendToLLM } from './interpreter';
import { generalSettings } from './storage-utils';
import { ModelConfig, Provider } from '../types/types';

const originalProviders = generalSettings.providers;

afterEach(() => {
	vi.unstubAllGlobals();
	generalSettings.providers = originalProviders;
});

async function requestHeaders(baseUrl: string, name: string): Promise<Record<string, string>> {
	const provider: Provider = { id: 'p1', name, baseUrl, apiKey: 'key' };
	const model: ModelConfig = { id: 'm1', providerId: 'p1', providerModelId: 'model', name: 'Model', enabled: true };
	generalSettings.providers = [provider];
	const fetchMock = vi.fn().mockRejectedValue(new Error('stop'));
	vi.stubGlobal('fetch', fetchMock);
	await expect(sendToLLM('ctx', '', [{ key: 'prompt_1', prompt: 'p' }], model)).rejects.toThrow('stop');
	return fetchMock.mock.calls[0][1].headers;
}

describe('Interpreter attribution headers', () => {
	test.each([
		['Mistral', 'https://api.mistral.ai/v1/chat/completions'],
		['Custom', 'https://example.com/v1/chat/completions'],
		['Perplexity', 'https://api.perplexity.ai/chat/completions']
	])('are not sent to %s', async (name, url) => {
		const headers = await requestHeaders(url, name);
		expect(headers).not.toHaveProperty('X-Title');
		expect(headers).not.toHaveProperty('HTTP-Referer');
		expect(headers.Authorization).toBe('Bearer key');
	});

	test('are sent to OpenRouter', async () => {
		const headers = await requestHeaders('https://openrouter.ai/api/v1/chat/completions', 'OpenRouter');
		expect(headers['X-Title']).toBe('Obsidian Web Clipper');
		expect(headers['HTTP-Referer']).toBe('https://obsidian.md/');
		expect(headers.Authorization).toBe('Bearer key');
	});
});
