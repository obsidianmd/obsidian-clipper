// @vitest-environment jsdom
import { describe, test, expect, beforeEach } from 'vitest';
import { parseForClip } from './clip-utils';

describe('parseForClip', () => {
	beforeEach(() => {
		document.documentElement.className = '';
		document.head.innerHTML = '';
		document.body.innerHTML = '';
		document.title = 'Original Page';
	});

	test('preserves region reader HTML verbatim without Defuddle stripping sidebar, footer, or nav elements', () => {
		document.documentElement.classList.add('obsidian-reader-active');
		document.body.innerHTML = `
			<div class="obsidian-reader-container">
				<div class="obsidian-reader-content">
					<main>
						<h1>Picked Region Title</h1>
						<article data-region-reader="true" data-original-html="<aside class=&quot;sidebar&quot;><p>Sidebar note</p></aside><footer class=&quot;site-footer&quot;><p>Footer text</p></footer><nav class=&quot;toc&quot;><a href=&quot;https://example.com/#sec&quot;>Jump</a></nav>">
							<p>Rendered copy</p>
						</article>
					</main>
				</div>
			</div>
		`;

		const result = parseForClip(document);
		expect(result.title).toBe('Picked Region Title');
		expect(result.content).toContain('Sidebar note');
		expect(result.content).toContain('Footer text');
		expect(result.content).toContain('Jump');
	});

	test('parses normal reader article data-original-html through Defuddle when not in region reader mode', () => {
		document.documentElement.classList.add('obsidian-reader-active');
		document.body.innerHTML = `
			<div class="obsidian-reader-container">
				<div class="obsidian-reader-content">
					<main>
						<h1>Full Article</h1>
						<article data-original-html="<p>Paragraph one.</p><nav class=&quot;nav&quot;><a href=&quot;https://example.com/nav&quot;>Skip nav</a></nav><p>Paragraph two.</p>">
							<p>Rendered</p>
						</article>
					</main>
				</div>
			</div>
		`;

		const result = parseForClip(document);
		expect(result.content).toContain('Paragraph one.');
		expect(result.content).toContain('Paragraph two.');
		expect(result.content).not.toContain('Skip nav');
	});
});
