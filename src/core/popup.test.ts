// @vitest-environment jsdom
import { describe, test, expect, vi, beforeAll } from 'vitest';
import './popup';

const mocks = vi.hoisted(() => ({
	url: 'https://example.com/a',
	storageListeners: [] as Array<(changes: any) => void>,
	messageListeners: [] as Array<(request: any, sender: any, sendResponse: any) => void>,
	fills: 0,
}));

vi.mock('../utils/browser-polyfill', () => ({
	default: {
		runtime: {
			getURL: (path: string) => path,
			connect: () => ({}),
			sendMessage: async (message: any) => {
				if (message.action === 'getActiveTab') return { tabId: 1 };
				if (message.action === 'getTabInfo') return { success: true, tab: { id: 1, url: mocks.url } };
				if (message.action === 'getHighlighterMode') return { isActive: false };
				return {};
			},
			onMessage: { addListener: (listener: any) => mocks.messageListeners.push(listener) },
		},
		storage: {
			local: {
				get: async () => ({}),
				set: async () => {},
				onChanged: { addListener: (listener: any) => mocks.storageListeners.push(listener) },
			},
			sync: { get: async () => ({}), set: async () => {} },
		},
		tabs: { query: async () => [], sendMessage: async () => ({}) },
		i18n: { getMessage: (key: string) => key, getUILanguage: () => 'en' },
	},
}));

vi.mock('../managers/template-manager', () => ({
	loadTemplates: async () => [{
		id: 'default',
		name: 'Default',
		behavior: 'create',
		noteNameFormat: '{{title}}',
		path: 'Clippings',
		noteContentFormat: '{{content}}',
		properties: [{ name: 'source', value: '{{url}}' }],
		triggers: [],
	}],
	createDefaultTemplate: () => ({}),
}));

vi.mock('../utils/content-extractor', () => ({
	extractPageContent: async () => ({ content: 'Content', highlights: [] }),
	initializePageContent: async () => {
		mocks.fills++;
		return { currentVariables: { '{{title}}': `Title of ${mocks.url}`, '{{url}}': mocks.url, '{{content}}': 'Content' } };
	},
}));

function field(id: string): HTMLInputElement {
	return document.getElementById(id) as HTMLInputElement;
}

function type(id: string, value: string) {
	field(id).value = value;
	field(id).dispatchEvent(new Event('input', { bubbles: true }));
}

// Wait for the fields to be filled again, then let the fill finish
async function waitForFill(fills: number) {
	await vi.waitFor(() => expect(mocks.fills).toBe(fills), { timeout: 30000 });
	await new Promise(resolve => setTimeout(resolve, 200));
}

describe('popup fields', () => {
	beforeAll(async () => {
		document.body.innerHTML = `
			<div class="error-message"></div>
			<div class="clipper">
				<select id="template-select"></select>
				<textarea id="note-name-field"></textarea>
				<div class="vault-path-container"><input id="path-name-field"></div>
				<div class="metadata-properties"></div>
				<textarea id="note-content-field"></textarea>
			</div>`;
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		document.dispatchEvent(new Event('DOMContentLoaded'));
		await waitForFill(1);
	}, 120000);

	test('fills the fields from the template', () => {
		expect(field('note-name-field').value).toBe('Title of https://example.com/a');
		expect(field('source').value).toBe('https://example.com/a');
	});

	test('keeps typed values when highlights change', async () => {
		type('note-name-field', 'My note name');
		type('source', 'My source');

		mocks.storageListeners.forEach(listener => listener({ highlights: { newValue: {} } }));
		await waitForFill(2);

		expect(field('note-name-field').value).toBe('My note name');
		expect(field('source').value).toBe('My source');
	}, 60000);

	test('keeps typed values when the page adds a tracking parameter to its URL', async () => {
		mocks.url = 'https://example.com/a?screen_view_count=2';
		mocks.storageListeners.forEach(listener => listener({ highlights: { newValue: {} } }));
		await waitForFill(3);

		expect(field('note-name-field').value).toBe('My note name');
		expect(field('source').value).toBe('My source');
	}, 60000);

	test('fills the fields again when the tab shows another page', async () => {
		mocks.url = 'https://example.com/b';
		mocks.messageListeners.forEach(listener => listener({ action: 'activeTabChanged', tabId: 1, isValidUrl: true }, {}, () => {}));
		await waitForFill(4);

		expect(field('note-name-field').value).toBe('Title of https://example.com/b');
		expect(field('source').value).toBe('https://example.com/b');
	}, 60000);
});
