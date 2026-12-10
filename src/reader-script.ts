import { Reader, type ReaderContent } from './utils/reader';
import browser from './utils/browser-polyfill';

// Initialize reader mode
(function() {
	// Check if the script has already been initialized
	if (window.hasOwnProperty('obsidianReaderInitialized')) {
		return;  // Exit if already initialized
	}

	// Mark as initialized
	(window as any).obsidianReaderInitialized = true;

	// Listen for messages from the content script
	browser.runtime.onMessage.addListener((request: any, sender: browser.Runtime.MessageSender, sendResponse: (response?: any) => void) => {
		if (request.action === "toggleReaderMode") {
			// When deactivating, respond before restore triggers a page reload
			if (document.documentElement.classList.contains('obsidian-reader-active')) {
				sendResponse({ success: true, isActive: false });
				Reader.toggle(document);
				return;
			}
			(async () => {
				try {
					const isActive = await Reader.toggle(document);
					document.documentElement.classList.toggle('obsidian-reader-active', isActive);
					browser.runtime.sendMessage({ action: "readerModeChanged", isActive });
					sendResponse({ success: true, isActive });
				} catch (error: unknown) {
					console.error('Error toggling reader mode:', error);
					sendResponse({ success: false, error: error instanceof Error ? error.message : 'Unknown error' });
				}
			})();
			return true;
		}

		if (request.action === "openRegionReaderMode") {
			const readerContent = request.readerContent as ReaderContent | undefined;
			if (!readerContent || !readerContent.content) {
				sendResponse({ success: false, error: 'Missing region content' });
				return;
			}
			(async () => {
				try {
					if (document.documentElement.classList.contains('obsidian-reader-active')) {
						await Reader.updateReaderContent(document, readerContent);
						sendResponse({ success: true, isActive: true });
					} else {
						Reader.preExtractedContent = readerContent;
						await Reader.apply(document);
						document.documentElement.classList.add('obsidian-reader-active');
						browser.runtime.sendMessage({ action: "readerModeChanged", isActive: true });
						sendResponse({ success: true, isActive: true });
					}
				} catch (error: unknown) {
					console.error('Error opening region reader mode:', error);
					sendResponse({ success: false, error: error instanceof Error ? error.message : 'Unknown error' });
				}
			})();
			return true;
		}
	});
})();