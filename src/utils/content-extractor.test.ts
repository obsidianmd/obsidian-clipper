// @vitest-environment jsdom
import { describe, test, expect, vi, afterEach } from 'vitest';
import { extractPageContent, initializePageContent, processHighlights } from './content-extractor';
import { TextHighlightData } from './highlighter';
import { generalSettings } from './storage-utils';
import browser from './browser-polyfill';

// Default settings already use highlighterEnabled + 'highlight-inline', the
// behavior these tests exercise.

function textHighlight(content: string): TextHighlightData {
	// xpath is empty so processing goes straight to the content-based path,
	// matching the common case where the recorded xpath (live/reader DOM)
	// doesn't resolve against the extracted article content.
	return { type: 'text', id: '1', xpath: '', content, startOffset: 0, endOffset: 0 };
}

describe('processHighlights — highlight-inline', () => {
	const article = '<p>A seismic shift is rocking the healthcare industry. Much like Uber once did.</p>';

	test('wraps a whole-paragraph highlight', () => {
		const result = processHighlights(article, [
			textHighlight('<p>A seismic shift is rocking the healthcare industry. Much like Uber once did.</p>'),
		]);
		expect(result).toContain('<mark>A seismic shift is rocking the healthcare industry. Much like Uber once did.</mark>');
	});

	// Regression for #446 / #852: a sentence highlighted within a paragraph was
	// dropped because it never equaled the full paragraph text.
	test('wraps a sentence highlighted within a paragraph', () => {
		const result = processHighlights(article, [
			textHighlight('<p>A seismic shift is rocking the healthcare industry.</p>'),
		]);
		expect(result).toContain('<mark>A seismic shift is rocking the healthcare industry.</mark>');
		expect(result).toContain('Much like Uber once did.');
	});

	// A partial highlight crossing an inline element must still wrap (the range
	// spans nodes, so it uses extractContents rather than surroundContents).
	test('wraps a partial highlight that spans an inline element', () => {
		const withLink = '<p>A <a href="#">seismic</a> shift is rocking the healthcare industry. Much like Uber.</p>';
		const result = processHighlights(withLink, [
			textHighlight('<p>A seismic shift is rocking the healthcare industry.</p>'),
		]);
		const mark = new DOMParser().parseFromString(result, 'text/html').querySelector('mark');
		expect(mark).not.toBeNull();
		expect(mark!.textContent?.replace(/\s+/g, ' ').trim()).toBe('A seismic shift is rocking the healthcare industry.');
		// The link must survive inside the mark, proving the range crossed it.
		expect(mark!.querySelector('a')).not.toBeNull();
	});
});

describe('initializePageContent and extractPageContent with pickedRegionHtml', () => {
	const originalBehavior = generalSettings.highlightBehavior;

	afterEach(() => {
		generalSettings.highlightBehavior = originalBehavior;
		vi.restoreAllMocks();
	});

	test('overrides Defuddle content with pickedRegionHtml while preserving page metadata and updating wordCount', async () => {
		const res = await initializePageContent(
			'',
			'',
			{},
			'https://example.com/post',
			[{ '@type': 'Article', headline: 'Schema Title' }],
			'<html><body><p>Full page</p></body></html>',
			[],
			'Page Title',
			'Jane Doe',
			'Desc',
			'https://example.com/favicon.ico',
			'https://example.com/img.png',
			'2026-01-01',
			'Example',
			500,
			'en',
			[{ name: 'keywords', content: 'test' }],
			'<div class="card"><h2>Picked Card</h2><p>Exact region content here.</p></div>',
			6
		);

		expect(res.currentVariables['{{title}}']).toBe('Page Title');
		expect(res.currentVariables['{{author}}']).toBe('Jane Doe');
		expect(res.currentVariables['{{words}}']).toBe('6');
		expect(res.currentVariables['{{fullHtml}}']).toContain('Full page');
		expect(res.currentVariables['{{content}}']).toContain('## Picked Card');
		expect(res.currentVariables['{{content}}']).toContain('Exact region content here.');
		expect(res.currentVariables['{{schema:@Article:headline}}']).toBe('Schema Title');
	});

	test('skips replace-content highlights when pickedRegionHtml is provided, but keeps highlight-inline', async () => {
		generalSettings.highlightBehavior = 'replace-content';
		const replacedSkipped = await initializePageContent(
			'<p>Full</p>',
			'',
			{},
			'https://example.com/post',
			undefined,
			'',
			[textHighlight('<p>Old Highlight</p>')],
			'Title',
			'',
			'',
			'',
			'',
			'',
			'',
			10,
			'en',
			[],
			'<p>Fresh picked region</p>',
			3
		);
		expect(replacedSkipped.currentVariables['{{content}}']).toContain('Fresh picked region');
		expect(replacedSkipped.currentVariables['{{content}}']).not.toContain('Old Highlight');

		generalSettings.highlightBehavior = 'highlight-inline';
		const inlineApplied = await initializePageContent(
			'<p>Full</p>',
			'',
			{},
			'https://example.com/post',
			undefined,
			'',
			[textHighlight('<p>picked region</p>')],
			'Title',
			'',
			'',
			'',
			'',
			'',
			'',
			10,
			'en',
			[],
			'<p>Fresh picked region text</p>',
			4
		);
		expect(inlineApplied.currentVariables['{{content}}']).toContain('==picked region==');
	});

	test('extractPageContent succeeds when Defuddle content is empty but pickedRegionHtml is present', async () => {
		vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValueOnce({
			content: '',
			selectedHtml: '',
			pickedRegionHtml: '<section><p>SPA widget content</p></section>',
			pickedRegionCount: 1,
			pickedRegionWordCount: 3,
			extractedContent: {},
			schemaOrgData: null,
			fullHtml: '<html></html>',
			highlights: [],
			title: 'Dashboard',
			author: '',
			description: '',
			domain: 'example.com',
			favicon: '',
			image: '',
			parseTime: 1,
			published: '',
			site: '',
			wordCount: 0,
			language: 'en',
			metaTags: [],
		} as any);

		const response = await extractPageContent(42);
		expect(response).not.toBeNull();
		expect(response?.pickedRegionHtml).toContain('SPA widget content');
	});
});
