// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

function getStylesheetLinks(): HTMLLinkElement[] {
	return Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href$="highlighter.css"]'));
}

let api: NonNullable<Window['__obsidianHighlighter']>;

beforeAll(async () => {
	await import('./content');
	api = window.__obsidianHighlighter!;
}, 30000);

afterEach(() => {
	getStylesheetLinks().forEach(link => link.remove());
});

describe('content script stylesheet', () => {
	it('adds the stylesheet only once while it stays in the page', () => {
		api.ensureHighlighterCSS();
		api.ensureHighlighterCSS();

		expect(getStylesheetLinks()).toHaveLength(1);
	});

	it('adds the stylesheet again after the page removes it', () => {
		api.ensureHighlighterCSS();
		expect(getStylesheetLinks()).toHaveLength(1);

		// Single-page sites such as Quartz replace the contents of <head> on navigation.
		getStylesheetLinks()[0].remove();
		expect(getStylesheetLinks()).toHaveLength(0);

		api.ensureHighlighterCSS();
		expect(getStylesheetLinks()).toHaveLength(1);
	});
});
