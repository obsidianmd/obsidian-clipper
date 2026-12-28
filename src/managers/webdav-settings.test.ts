// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadWebDAVSettings = vi.fn();
const saveWebDAVSettings = vi.fn();
const exportSettingsToWebDAV = vi.fn();

vi.mock('../utils/webdav', () => ({
	loadWebDAVSettings: (...args: unknown[]) => loadWebDAVSettings(...args),
	saveWebDAVSettings: (...args: unknown[]) => saveWebDAVSettings(...args),
	exportSettingsToWebDAV: (...args: unknown[]) => exportSettingsToWebDAV(...args),
}));
vi.mock('../utils/i18n', () => ({ getMessage: (key: string) => key }));

function buildDom(): void {
	document.body.innerHTML = `
		<input id="webdav-url" value="">
		<input id="webdav-username" value="">
		<input id="webdav-password" value="">
		<input id="webdav-include-api-keys" type="checkbox">
		<button id="webdav-export-btn" type="button"></button>
		<div id="webdav-export-status"></div>`;
}

async function loadManager() {
	vi.resetModules();
	return vi.importActual<{ initializeWebDAVSettings: () => Promise<void> }>('./webdav-settings');
}

beforeEach(() => {
	vi.clearAllMocks();
	buildDom();
	loadWebDAVSettings.mockResolvedValue({
		url: 'https://dav.example.com/clipper.json', username: 'alice', password: 'secret', includeApiKeys: true,
	});
	saveWebDAVSettings.mockResolvedValue(undefined);
	exportSettingsToWebDAV.mockResolvedValue({ ok: true, status: 201 });
});

describe('initializeWebDAVSettings', () => {
	it('fills the form from stored settings and saves on change', async () => {
		const manager = await loadManager();
		await manager.initializeWebDAVSettings();

		expect((document.getElementById('webdav-url') as HTMLInputElement).value).toBe('https://dav.example.com/clipper.json');
		expect((document.getElementById('webdav-username') as HTMLInputElement).value).toBe('alice');
		expect((document.getElementById('webdav-password') as HTMLInputElement).value).toBe('secret');
		expect((document.getElementById('webdav-include-api-keys') as HTMLInputElement).checked).toBe(true);

		const urlInput = document.getElementById('webdav-url') as HTMLInputElement;
		urlInput.value = 'https://dav.example.com/other.json';
		urlInput.dispatchEvent(new Event('change'));
		expect(saveWebDAVSettings).toHaveBeenCalledWith({
			url: 'https://dav.example.com/other.json', username: 'alice', password: 'secret', includeApiKeys: true,
		});
	});

	it('exports with the form values and shows success feedback', async () => {
		const manager = await loadManager();
		await manager.initializeWebDAVSettings();

		const button = document.getElementById('webdav-export-btn') as HTMLButtonElement;
		button.click();

		await vi.waitFor(() => expect(exportSettingsToWebDAV).toHaveBeenCalled());
		expect(exportSettingsToWebDAV).toHaveBeenCalledWith({
			url: 'https://dav.example.com/clipper.json', username: 'alice', password: 'secret', includeApiKeys: true,
		});
		expect(saveWebDAVSettings).toHaveBeenCalled();
		await vi.waitFor(() => expect(document.getElementById('webdav-export-status')?.textContent).toBe('webdavExportSuccess'));
		expect(button.disabled).toBe(false);
	});

	it('shows an error message for a failed export', async () => {
		exportSettingsToWebDAV.mockResolvedValue({ ok: false, status: 401, error: 'auth' });
		const manager = await loadManager();
		await manager.initializeWebDAVSettings();

		(document.getElementById('webdav-export-btn') as HTMLButtonElement).click();

		await vi.waitFor(() => expect(document.getElementById('webdav-export-status')?.textContent).toBe('webdavAuthError'));
	});
});
