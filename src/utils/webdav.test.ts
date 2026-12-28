import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import browser from './browser-polyfill';
import {
	createBasicAuthHeader,
	DEFAULT_WEBDAV_SETTINGS,
	exportSettingsToWebDAV,
	loadWebDAVSettings,
	normalizeWebDAVSettings,
	saveWebDAVSettings,
	validateWebDAVUrl,
	WEBDAV_SETTINGS_KEY,
} from './webdav';

const baseSettings = {
	url: 'https://dav.example.com/clipper.json',
	username: 'alice',
	password: 'secret',
	includeApiKeys: false,
};

describe('validateWebDAVUrl', () => {
	it('accepts http and https URLs only', () => {
		expect(validateWebDAVUrl('https://dav.example.com/clipper.json')).toBe(true);
		expect(validateWebDAVUrl(' http://100.100.1.1/dav/c.json ')).toBe(true);
		expect(validateWebDAVUrl('ftp://dav.example.com/c.json')).toBe(false);
		expect(validateWebDAVUrl('javascript:alert(1)')).toBe(false);
		expect(validateWebDAVUrl('')).toBe(false);
		expect(validateWebDAVUrl('not a url')).toBe(false);
	});
});

describe('createBasicAuthHeader', () => {
	it('base64-encodes credentials as UTF-8, including non-ASCII', () => {
		expect(createBasicAuthHeader('alice', 'secret')).toBe('Basic YWxpY2U6c2VjcmV0');
		const header = createBasicAuthHeader('用户', '密码');
		const decoded = Buffer.from(header.replace('Basic ', ''), 'base64').toString('utf8');
		expect(decoded).toBe('用户:密码');
	});
});

describe('normalizeWebDAVSettings / loadWebDAVSettings', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it('returns defaults for missing or malformed stored values', () => {
		expect(normalizeWebDAVSettings(undefined)).toEqual(DEFAULT_WEBDAV_SETTINGS);
		expect(normalizeWebDAVSettings({ url: 123, includeApiKeys: 'yes' })).toEqual(DEFAULT_WEBDAV_SETTINGS);
	});

	it('reads stored settings and falls back to defaults on errors', async () => {
		const get = vi.spyOn(browser.storage.local, 'get');
		get.mockResolvedValueOnce({
			[WEBDAV_SETTINGS_KEY]: { url: 'https://dav.example.com/c.json', username: 'u', password: 'p', includeApiKeys: true },
		});
		await expect(loadWebDAVSettings()).resolves.toEqual({
			url: 'https://dav.example.com/c.json', username: 'u', password: 'p', includeApiKeys: true,
		});

		vi.spyOn(console, 'error').mockImplementation(() => {});
		get.mockRejectedValueOnce(new Error('storage error'));
		await expect(loadWebDAVSettings()).resolves.toEqual(DEFAULT_WEBDAV_SETTINGS);
	});

	it('saves normalized settings into storage.local', async () => {
		const set = vi.spyOn(browser.storage.local, 'set').mockResolvedValueOnce(undefined);
		await saveWebDAVSettings(baseSettings);
		expect(set).toHaveBeenCalledWith({ [WEBDAV_SETTINGS_KEY]: baseSettings });
	});
});

describe('exportSettingsToWebDAV', () => {
	let sendMessage: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.restoreAllMocks();
		vi.spyOn(browser.storage.sync, 'get').mockResolvedValue({
			template_list: [],
			interpreter_settings: { providers: [{ id: 'p1', apiKey: 'sk-secret' }] },
		});
		sendMessage = vi.spyOn(browser.runtime, 'sendMessage');
	});

	afterEach(() => {
		delete (browser as any).permissions;
	});

	it('PUTs the exported settings JSON with Content-Type and Basic auth', async () => {
		sendMessage.mockResolvedValueOnce({ ok: true, status: 201, text: '' });
		const result = await exportSettingsToWebDAV(baseSettings);

		expect(result).toEqual({ ok: true, status: 201 });
		expect(sendMessage).toHaveBeenCalledTimes(1);
		const message = sendMessage.mock.calls[0][0] as any;
		expect(message.action).toBe('fetchProxy');
		expect(message.url).toBe(baseSettings.url);
		expect(message.options.method).toBe('PUT');
		expect(message.options.headers['Content-Type']).toBe('application/json');
		expect(message.options.headers.Authorization).toBe(createBasicAuthHeader('alice', 'secret'));
		const exported = JSON.parse(message.options.body);
		expect(exported.interpreter_settings.providers[0].apiKey).toBeUndefined();
	});

	it('sends no Authorization header when username and password are empty', async () => {
		sendMessage.mockResolvedValueOnce({ ok: true, status: 204, text: '' });
		await exportSettingsToWebDAV({ ...baseSettings, username: '', password: '' });
		const message = sendMessage.mock.calls[0][0] as any;
		expect(message.options.headers.Authorization).toBeUndefined();
	});

	it('keeps apiKey in the payload when includeApiKeys is true', async () => {
		sendMessage.mockResolvedValueOnce({ ok: true, status: 200, text: '' });
		await exportSettingsToWebDAV({ ...baseSettings, includeApiKeys: true });
		const message = sendMessage.mock.calls[0][0] as any;
		expect(JSON.parse(message.options.body).interpreter_settings.providers[0].apiKey).toBe('sk-secret');
	});

	it('maps HTTP failures to error codes', async () => {
		sendMessage.mockResolvedValueOnce({ ok: false, status: 401, text: '' });
		expect((await exportSettingsToWebDAV(baseSettings)).error).toBe('auth');
		sendMessage.mockResolvedValueOnce({ ok: false, status: 404, text: '' });
		expect((await exportSettingsToWebDAV(baseSettings)).error).toBe('not-found');
		sendMessage.mockResolvedValueOnce({ ok: false, status: 500, text: '' });
		expect((await exportSettingsToWebDAV(baseSettings))).toEqual({ ok: false, status: 500, error: 'http-error' });
	});

	it('does not send anything for an invalid URL', async () => {
		const result = await exportSettingsToWebDAV({ ...baseSettings, url: 'ftp://x' });
		expect(result).toEqual({ ok: false, status: 0, error: 'invalid-url' });
		expect(sendMessage).not.toHaveBeenCalled();
	});

	it('requests permission once on CORS_PERMISSION_NEEDED and retries after approval', async () => {
		const request = vi.fn().mockResolvedValueOnce(true);
		(browser as any).permissions = { request };
		sendMessage
			.mockResolvedValueOnce({ ok: false, status: 0, text: '', error: 'CORS_PERMISSION_NEEDED' })
			.mockResolvedValueOnce({ ok: true, status: 200, text: '' });

		const result = await exportSettingsToWebDAV(baseSettings);

		expect(result).toEqual({ ok: true, status: 200 });
		expect(request).toHaveBeenCalledTimes(1);
		expect(request).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
		expect(sendMessage).toHaveBeenCalledTimes(2);
	});

	it('returns permission when the permission request is denied', async () => {
		(browser as any).permissions = { request: vi.fn().mockResolvedValueOnce(false) };
		sendMessage.mockResolvedValueOnce({ ok: false, status: 0, text: '', error: 'CORS_PERMISSION_NEEDED' });

		const result = await exportSettingsToWebDAV(baseSettings);

		expect(result).toEqual({ ok: false, status: 0, error: 'permission' });
		expect(sendMessage).toHaveBeenCalledTimes(1);
	});

	it('reports network errors when sendMessage throws', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		sendMessage.mockRejectedValueOnce(new Error('no background'));
		expect(await exportSettingsToWebDAV(baseSettings)).toEqual({ ok: false, status: 0, error: 'network' });
	});

	it('reports a network error when the sync storage read rejects', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(browser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage error'));
		expect(await exportSettingsToWebDAV(baseSettings)).toEqual({ ok: false, status: 0, error: 'network' });
		expect(sendMessage).not.toHaveBeenCalled();
	});
});
