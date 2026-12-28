import { getMessage } from '../utils/i18n';
import {
	exportSettingsToWebDAV,
	loadWebDAVSettings,
	saveWebDAVSettings,
	WebDAVErrorCode,
	WebDAVSettings,
} from '../utils/webdav';

function getInput(id: string): HTMLInputElement | null {
	return document.getElementById(id) as HTMLInputElement | null;
}

function setStatus(message: string): void {
	const status = document.getElementById('webdav-export-status');
	if (status) {
		status.textContent = message;
	}
}

function readFormSettings(): WebDAVSettings {
	return {
		url: getInput('webdav-url')?.value ?? '',
		username: getInput('webdav-username')?.value ?? '',
		password: getInput('webdav-password')?.value ?? '',
		includeApiKeys: getInput('webdav-include-api-keys')?.checked ?? true,
	};
}

function writeFormSettings(settings: WebDAVSettings): void {
	const urlInput = getInput('webdav-url');
	const usernameInput = getInput('webdav-username');
	const passwordInput = getInput('webdav-password');
	const includeApiKeysInput = getInput('webdav-include-api-keys');
	if (urlInput) urlInput.value = settings.url;
	if (usernameInput) usernameInput.value = settings.username;
	if (passwordInput) passwordInput.value = settings.password;
	if (includeApiKeysInput) includeApiKeysInput.checked = settings.includeApiKeys;
}

function getErrorMessage(error: WebDAVErrorCode | undefined, status: number): string {
	switch (error) {
		case 'invalid-url':
			return getMessage('webdavInvalidUrl');
		case 'auth':
			return getMessage('webdavAuthError');
		case 'not-found':
			return getMessage('webdavPathError');
		case 'permission':
			return getMessage('webdavPermissionError');
		case 'network':
			return getMessage('webdavNetworkError');
		default:
			return status > 0
				? `${getMessage('webdavHttpError')} (HTTP ${status})`
				: getMessage('webdavHttpError');
	}
}

function persistSettings(): Promise<void> {
	return saveWebDAVSettings(readFormSettings()).catch(error => {
		console.error('Failed to save WebDAV settings:', error);
	});
}

export async function initializeWebDAVSettings(): Promise<void> {
	const urlInput = getInput('webdav-url');
	const exportButton = document.getElementById('webdav-export-btn') as HTMLButtonElement | null;
	if (!urlInput || !exportButton) {
		return;
	}

	writeFormSettings(await loadWebDAVSettings());

	for (const id of ['webdav-url', 'webdav-username', 'webdav-password', 'webdav-include-api-keys']) {
		getInput(id)?.addEventListener('change', () => { void persistSettings(); });
	}

	exportButton.addEventListener('click', async () => {
		if (exportButton.disabled) {
			return;
		}
		exportButton.disabled = true;
		setStatus(getMessage('webdavExporting'));
		try {
			const settings = readFormSettings();
			await persistSettings();
			const result = await exportSettingsToWebDAV(settings);
			setStatus(result.ok ? getMessage('webdavExportSuccess') : getErrorMessage(result.error, result.status));
		} catch (error) {
			console.error('WebDAV export failed:', error);
			setStatus(getMessage('webdavNetworkError'));
		} finally {
			exportButton.disabled = false;
		}
	});
}
