import browser from './browser-polyfill';

/**
 * Attempts to copy text to clipboard using multiple fallback methods.
 * This is particularly useful in iframe contexts where the standard Clipboard API may be blocked.
 *
 * @param text - The text to copy to clipboard
 * @returns Promise that resolves to true if successful, false otherwise
 */
export async function copyToClipboard(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		// Fall through to content script fallback
	}

	try {
		const response = await browser.runtime.sendMessage({
			action: 'copy-to-clipboard',
			text: text
		}) as { success: boolean; error?: string } | undefined;

		if (response && response.success) {
			return true;
		} else {
			console.error('Content script clipboard fallback failed:', response?.error);
			return false;
		}
	} catch (contentScriptError) {
		console.error('All clipboard methods failed:', contentScriptError);
		return false;
	}
}

/**
 * Copies text to the clipboard without changing its line endings.
 *
 * On Windows, Chromium turns every LF into CRLF in `navigator.clipboard.writeText`,
 * see https://issues.chromium.org/issues/40873740. Data set in a copy event is written as is.
 *
 * @param text - The text to copy to clipboard
 * @returns true if successful, false otherwise
 */
function copyWithLineEndings(text: string): boolean {
	let isCopied = false;

	const handleCopy = (event: ClipboardEvent) => {
		if (!event.clipboardData) return;
		event.clipboardData.setData('text/plain', text);
		event.preventDefault();
		event.stopImmediatePropagation();
		isCopied = true;
	};

	document.addEventListener('copy', handleCopy, true);
	try {
		return document.execCommand('copy') && isCopied;
	} catch {
		return false;
	} finally {
		document.removeEventListener('copy', handleCopy, true);
	}
}

/**
 * Copies note content to the clipboard for Obsidian, which saves it as is.
 *
 * @param text - The note content to copy to clipboard
 * @returns Promise that resolves to true if successful, false otherwise
 */
export async function copyNoteToClipboard(text: string): Promise<boolean> {
	const { os } = await browser.runtime.getPlatformInfo();
	if (os === 'win' && copyWithLineEndings(text)) {
		return true;
	}
	return copyToClipboard(text);
}
