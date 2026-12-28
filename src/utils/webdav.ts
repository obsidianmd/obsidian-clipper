import browser from './browser-polyfill';
import { buildSettingsExportData } from './settings-export';

export interface WebDAVSettings {
	url: string;
	username: string;
	password: string;
	includeApiKeys: boolean;
}

export type WebDAVErrorCode = 'invalid-url' | 'auth' | 'not-found' | 'http-error' | 'network' | 'permission';

export interface WebDAVExportResult {
	ok: boolean;
	status: number;
	error?: WebDAVErrorCode;
}

export const WEBDAV_SETTINGS_KEY = 'webdavSettings';

export const DEFAULT_WEBDAV_SETTINGS: WebDAVSettings = {
	url: '',
	username: '',
	password: '',
	includeApiKeys: true,
};

interface FetchProxyResponse {
	ok?: boolean;
	status?: number;
	text?: string;
	error?: string;
}

export function normalizeWebDAVSettings(value: unknown): WebDAVSettings {
	const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
	return {
		url: typeof source.url === 'string' ? source.url : DEFAULT_WEBDAV_SETTINGS.url,
		username: typeof source.username === 'string' ? source.username : DEFAULT_WEBDAV_SETTINGS.username,
		password: typeof source.password === 'string' ? source.password : DEFAULT_WEBDAV_SETTINGS.password,
		includeApiKeys: typeof source.includeApiKeys === 'boolean' ? source.includeApiKeys : DEFAULT_WEBDAV_SETTINGS.includeApiKeys,
	};
}

export async function loadWebDAVSettings(): Promise<WebDAVSettings> {
	try {
		const stored = await browser.storage.local.get(WEBDAV_SETTINGS_KEY);
		return normalizeWebDAVSettings(stored?.[WEBDAV_SETTINGS_KEY]);
	} catch (error) {
		console.error('Failed to load WebDAV settings:', error);
		return { ...DEFAULT_WEBDAV_SETTINGS };
	}
}

export async function saveWebDAVSettings(settings: WebDAVSettings): Promise<void> {
	await browser.storage.local.set({ [WEBDAV_SETTINGS_KEY]: normalizeWebDAVSettings(settings) });
}

export function validateWebDAVUrl(value: string): boolean {
	try {
		const url = new URL(value.trim());
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

export function createBasicAuthHeader(username: string, password: string): string {
	const bytes = new TextEncoder().encode(`${username}:${password}`);
	let binary = '';
	bytes.forEach(byte => { binary += String.fromCharCode(byte); });
	return `Basic ${btoa(binary)}`;
}

async function sendFetchProxy(url: string, options: { method: string; headers: Record<string, string>; body: string }): Promise<FetchProxyResponse> {
	return await browser.runtime.sendMessage({ action: 'fetchProxy', url, options }) as FetchProxyResponse;
}

function mapHttpFailure(status: number): WebDAVErrorCode {
	if (status === 401 || status === 403) {
		return 'auth';
	}
	if (status === 404 || status === 409) {
		return 'not-found';
	}
	return 'http-error';
}

export async function exportSettingsToWebDAV(settings: WebDAVSettings): Promise<WebDAVExportResult> {
	const url = settings.url.trim();
	if (!validateWebDAVUrl(url)) {
		return { ok: false, status: 0, error: 'invalid-url' };
	}

	try {
		const payload = await buildSettingsExportData({ includeApiKeys: settings.includeApiKeys });
		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		if (settings.username || settings.password) {
			headers.Authorization = createBasicAuthHeader(settings.username, settings.password);
		}
		const options = { method: 'PUT', headers, body: JSON.stringify(payload, null, 2) };

		let response = await sendFetchProxy(url, options);

		if (!response?.ok && response?.error === 'CORS_PERMISSION_NEEDED') {
			const permissions = (browser as any).permissions;
			if (!permissions?.request) {
				return { ok: false, status: response.status ?? 0, error: 'permission' };
			}
			const granted = await permissions.request({ origins: ['<all_urls>'] });
			if (!granted) {
				return { ok: false, status: response.status ?? 0, error: 'permission' };
			}
			response = await sendFetchProxy(url, options);
		}

		const status = typeof response?.status === 'number' ? response.status : 0;
		if (response?.ok) {
			return { ok: true, status };
		}
		if (response?.error === 'CORS_PERMISSION_NEEDED') {
			return { ok: false, status, error: 'permission' };
		}
		if (response?.error) {
			return { ok: false, status, error: 'network' };
		}
		return { ok: false, status, error: mapHttpFailure(status) };
	} catch (error) {
		console.error('WebDAV export request failed:', error);
		return { ok: false, status: 0, error: 'network' };
	}
}
