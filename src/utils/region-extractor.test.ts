// @vitest-environment jsdom
import { describe, test, expect, beforeEach } from 'vitest';
import { dedupeAndSortElements, extractRegionsHtml } from './region-extractor';

describe('dedupeAndSortElements', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	test('removes disconnected and duplicate nodes, drops descendants, and sorts in DOM order', () => {
		document.body.innerHTML = `
			<section id="s1"><p id="p1">First</p><div id="d1"><span id="sp1">Inner</span></div></section>
			<section id="s2"><p id="p2">Second</p></section>
			<section id="s3"><p id="p3">Third</p></section>
		`;
		const s1 = document.getElementById('s1')!;
		const sp1 = document.getElementById('sp1')!;
		const p2 = document.getElementById('p2')!;
		const p3 = document.getElementById('p3')!;
		const detached = document.createElement('div');

		const result = dedupeAndSortElements([p3, sp1, detached, p2, s1, p2]);
		expect(result).toEqual([s1, p2, p3]);
	});
});

describe('extractRegionsHtml', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	test('strips clipper UI, scripts, styles, inline style, and code block chrome', () => {
		document.body.innerHTML = `
			<article id="target" style="color: red;">
				<h2>Title</h2>
				<p>Hello world</p>
				<div class="obsidian-region-picker-menu">Picker Bar</div>
				<div id="obsidian-clipper-container">Sidebar</div>
				<script>alert("xss")</script>
				<style>.a { color: blue; }</style>
				<noscript>Enable JS</noscript>
				<pre><button class="copy-code-button">Copy</button><span class="hljs-ln-numbers">1</span><code>const x = 1;</code></pre>
			</article>
		`;
		const target = document.getElementById('target')!;
		const res = extractRegionsHtml([target], 'https://example.com/posts/1');

		expect(res.count).toBe(1);
		expect(res.html).not.toContain('alert("xss")');
		expect(res.html).not.toContain('.a { color: blue; }');
		expect(res.html).not.toContain('Enable JS');
		expect(res.html).not.toContain('Picker Bar');
		expect(res.html).not.toContain('Sidebar');
		expect(res.html).not.toContain('style=');
		expect(res.html).not.toContain('copy-code-button');
		expect(res.html).not.toContain('hljs-ln-numbers');
		expect(res.html).toContain('<code>const x = 1;</code>');
		expect(res.wordCount).toBeGreaterThanOrEqual(4);
	});

	test('protects KaTeX mathml and converts MathJax script tags', () => {
		document.body.innerHTML = `
			<div id="math-box">
				<span class="katex">
					<span class="katex-mathml"><math style="font-size:1em"><annotation encoding="application/x-tex">E=mc^2</annotation></math></span>
					<span class="katex-html" aria-hidden="true">visual-noise</span>
				</span>
				<script type="math/tex">a^2+b^2=c^2</script>
				<script type="math/tex; mode=display">\\int_0^1 x dx</script>
			</div>
		`;
		const box = document.getElementById('math-box')!;
		const res = extractRegionsHtml([box], 'https://example.com/');

		expect(res.html).not.toContain('visual-noise');
		expect(res.html).toContain('E=mc^2');
		expect(res.html).toContain('$a^2+b^2=c^2$');
		expect(res.html).toContain('$$\\int_0^1 x dx$$');
		expect(res.html).not.toContain('<script');
	});

	test('promotes lazy images and absolutizes src, href, srcset, poster, and strips javascript: href', () => {
		document.body.innerHTML = `
			<div id="media">
				<img id="img1" src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" data-src="/images/hero.png" data-srcset="/images/hero-1x.png 1x, /images/hero-2x.png 2x" />
				<picture><source srcset="/images/pic.webp 1x, https://cdn.example.com/pic2.webp 2x" /></picture>
				<video poster="/images/poster.jpg"></video>
				<a href="/about">About</a>
				<a href="#section">Jump</a>
				<a href="mailto:test@example.com">Mail</a>
				<a href="javascript:void(0)">JS</a>
			</div>
		`;
		const media = document.getElementById('media')!;
		const res = extractRegionsHtml([media], 'https://example.com/blog/post');
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		const img = parsed.querySelector('#img1')!;
		expect(img.getAttribute('src')).toBe('https://example.com/images/hero.png');
		expect(img.getAttribute('srcset')).toBe('https://example.com/images/hero-1x.png 1x, https://example.com/images/hero-2x.png 2x');

		const source = parsed.querySelector('picture source')!;
		expect(source.getAttribute('srcset')).toBe('https://example.com/images/pic.webp 1x, https://cdn.example.com/pic2.webp 2x');

		const video = parsed.querySelector('video')!;
		expect(video.getAttribute('poster')).toBe('https://example.com/images/poster.jpg');

		const links = parsed.querySelectorAll('a');
		expect(links[0].getAttribute('href')).toBe('https://example.com/about');
		expect(links[1].getAttribute('href')).toBe('#section');
		expect(links[2].getAttribute('href')).toBe('mailto:test@example.com');
		expect(links[3].hasAttribute('href')).toBe(false);
	});

	test('materializes Shadow DOM stamps on clone and strips embedded scripts', () => {
		document.body.innerHTML = `
			<div id="shadow-wrap">
				<custom-card data-defuddle-shadow="<div class='inner'><p>Shadow text</p><slot></slot><script>bad()</script><style>p{}</style></div>"><span>Slotted</span></custom-card>
			</div>
		`;
		const wrap = document.getElementById('shadow-wrap')!;
		const res = extractRegionsHtml([wrap], 'https://example.com/');

		expect(res.html).toContain('Shadow text');
		expect(res.html).toContain('Slotted');
		expect(res.html).not.toContain('data-defuddle-shadow');
		expect(res.html).not.toContain('bad()');
		expect(res.html).not.toContain('<style');
		// Live DOM must still remain untouched (attribute preserved on original element until clearShadowStamps runs).
		expect(wrap.querySelector('custom-card')?.hasAttribute('data-defuddle-shadow')).toBe(true);
	});

	test('wraps orphan table row, cell, and list item clones', () => {
		document.body.innerHTML = `
			<table><tbody><tr id="row"><td id="cell">Cell</td></tr></tbody></table>
			<ul><li id="item">Item</li></ul>
		`;
		const row = document.getElementById('row')!;
		const rowRes = extractRegionsHtml([row], 'https://example.com/');
		expect(rowRes.html).toMatch(/^<table><tbody><tr id="row"><td id="cell">Cell<\/td><\/tr><\/tbody><\/table>$/);

		const cell = document.getElementById('cell')!;
		const cellRes = extractRegionsHtml([cell], 'https://example.com/');
		expect(cellRes.html).toMatch(/^<table><tbody><tr><td id="cell">Cell<\/td><\/tr><\/tbody><\/table>$/);

		const item = document.getElementById('item')!;
		const itemRes = extractRegionsHtml([item], 'https://example.com/');
		expect(itemRes.html).toBe('<ul><li id="item">Item</li></ul>');
	});
});
