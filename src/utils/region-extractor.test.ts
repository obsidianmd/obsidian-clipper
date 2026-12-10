// @vitest-environment jsdom
import { describe, test, expect, beforeEach } from 'vitest';
import { absolutizeSrcset, dedupeAndSortElements, extractRegionsHtml, extractRegionsHtmlForReader } from './region-extractor';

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

describe('extractRegionsHtmlForReader', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	test('deduplicates h1 matching title only when other content or media remains', () => {
		document.body.innerHTML = `
			<section id="with-body">
				<h1>  My   Article  Title </h1>
				<p>Paragraph body content.</p>
			</section>
			<section id="only-title">
				<h1>My Article Title</h1>
			</section>
			<section id="different-title">
				<h1>Section Heading</h1>
				<p>More text.</p>
			</section>
			<section id="title-and-image">
				<h1>My Article Title</h1>
				<img src="/hero.png" alt="Hero" />
			</section>
		`;

		const withBody = extractRegionsHtmlForReader(
			[document.getElementById('with-body')!],
			'https://example.com/',
			{ title: 'my article title' }
		);
		expect(withBody.html).not.toContain('<h1>');
		expect(withBody.html).toContain('Paragraph body content.');

		const onlyTitle = extractRegionsHtmlForReader(
			[document.getElementById('only-title')!],
			'https://example.com/',
			{ title: 'My Article Title' }
		);
		expect(onlyTitle.html).toContain('<h1>My Article Title</h1>');

		const differentTitle = extractRegionsHtmlForReader(
			[document.getElementById('different-title')!],
			'https://example.com/',
			{ title: 'My Article Title' }
		);
		expect(differentTitle.html).toContain('<h1>Section Heading</h1>');

		const titleAndImg = extractRegionsHtmlForReader(
			[document.getElementById('title-and-image')!],
			'https://example.com/',
			{ title: 'My Article Title' }
		);
		expect(titleAndImg.html).not.toContain('<h1>');
		expect(titleAndImg.html).toContain('https://example.com/hero.png');
	});

	test('stamps rendered SVG dimensions when missing and removes hidden SVGs', () => {
		document.body.innerHTML = `
			<div id="svg-box">
				<svg id="chart" viewBox="0 0 100 50"><rect width="100" height="50" /></svg>
				<svg id="explicit" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" /></svg>
				<svg id="hidden-icon" style="display: none;" viewBox="0 0 16 16"><path d="M0 0h16v16H0z" /></svg>
				<p>Chart caption</p>
			</div>
		`;

		const chart = document.getElementById('chart')!;
		chart.getBoundingClientRect = () => ({ width: 320.4, height: 180.6, top: 0, left: 0, bottom: 180.6, right: 320.4, x: 0, y: 0, toJSON: () => {} });
		const hiddenIcon = document.getElementById('hidden-icon')!;
		hiddenIcon.getBoundingClientRect = () => ({ width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0, x: 0, y: 0, toJSON: () => {} });

		const res = extractRegionsHtmlForReader([document.getElementById('svg-box')!], 'https://example.com/');
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		const clonedChart = parsed.querySelector('#chart')!;
		expect(clonedChart.getAttribute('width')).toBe('320');
		expect(clonedChart.getAttribute('height')).toBe('181');

		const clonedExplicit = parsed.querySelector('#explicit')!;
		expect(clonedExplicit.getAttribute('width')).toBe('32');
		expect(clonedExplicit.getAttribute('height')).toBe('32');

		expect(parsed.querySelector('#hidden-icon')).toBeNull();
	});

	test('wraps multiple regions in .obsidian-reader-region and leaves single region unwrapped', () => {
		document.body.innerHTML = `
			<div id="r1"><p>First region</p></div>
			<div id="r2"><p>Second region</p></div>
		`;
		const r1 = document.getElementById('r1')!;
		const r2 = document.getElementById('r2')!;

		const single = extractRegionsHtmlForReader([r1], 'https://example.com/');
		expect(single.count).toBe(1);
		expect(single.html).not.toContain('obsidian-reader-region');

		const multi = extractRegionsHtmlForReader([r1, r2], 'https://example.com/');
		expect(multi.count).toBe(2);
		const parsed = new DOMParser().parseFromString(multi.html, 'text/html');
		expect(parsed.querySelectorAll('.obsidian-reader-region').length).toBe(2);
	});

	test('strips inline event handlers and non-body head tags', () => {
		document.body.innerHTML = `
			<div id="dirty" onclick="evil()">
				<meta name="test" content="val" />
				<link rel="stylesheet" href="/app.css" />
				<title>Inline Title</title>
				<p onmouseover="track()">Clean paragraph</p>
			</div>
		`;
		const res = extractRegionsHtmlForReader([document.getElementById('dirty')!], 'https://example.com/');
		expect(res.html).not.toContain('onclick');
		expect(res.html).not.toContain('onmouseover');
		expect(res.html).not.toContain('<meta');
		expect(res.html).not.toContain('<link');
		expect(res.html).not.toContain('<title');
		expect(res.html).toContain('Clean paragraph');
	});

	test('preserves Substack CDN srcset URLs containing commas on source and img', () => {
		const webp424 = 'https://substackcdn.com/image/fetch/$s_!OBj8!,w_424,c_limit,f_webp,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F6a41f39c.png';
		const webp848 = 'https://substackcdn.com/image/fetch/$s_!OBj8!,w_848,c_limit,f_webp,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F6a41f39c.png';
		const auto424 = 'https://substackcdn.com/image/fetch/$s_!OBj8!,w_424,c_limit,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F6a41f39c.png';
		const auto1456 = 'https://substackcdn.com/image/fetch/$s_!OBj8!,w_1456,c_limit,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F6a41f39c.png';
		const avatar1x = 'https://substackcdn.com/image/fetch/$s_!87gJ!,w_36,h_36,c_fill,f_auto,q_auto:good/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Favatar.png';
		const avatar2x = 'https://substackcdn.com/image/fetch/$s_!87gJ!,w_72,h_72,c_fill,f_auto,q_auto:good/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Favatar.png';

		document.body.innerHTML = `
			<div id="substack-post">
				<figure>
					<picture>
						<source type="image/webp" srcset="${webp424} 424w, ${webp848} 848w" sizes="100vw" />
						<img src="${auto1456}" srcset="${auto424} 424w, ${auto1456} 1456w" alt="Chart" />
					</picture>
					<div class="image-link-expand">
						<button type="button">Restack</button>
						<button type="button">Expand</button>
					</div>
					<figcaption>Caption text</figcaption>
				</figure>
				<img id="avatar" src="${avatar1x}" srcset="${avatar1x} 1x, ${avatar2x} 2x" alt="Avatar" />
			</div>
		`;

		const res = extractRegionsHtmlForReader(
			[document.getElementById('substack-post')!],
			'https://substack.com/inbox/post/228429896'
		);
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		const source = parsed.querySelector('picture source')!;
		expect(source.getAttribute('srcset')).toBe(`${webp424} 424w, ${webp848} 848w`);

		const heroImg = parsed.querySelector('picture img')!;
		expect(heroImg.getAttribute('srcset')).toBe(`${auto424} 424w, ${auto1456} 1456w`);
		expect(heroImg.getAttribute('src')).toBe(auto1456);

		const avatarImg = parsed.querySelector('#avatar')!;
		expect(avatarImg.getAttribute('srcset')).toBe(`${avatar1x} 1x, ${avatar2x} 2x`);

		expect(res.html).not.toContain('https://substack.com/inbox/post/w_424');
		expect(parsed.querySelectorAll('figure button').length).toBe(0);
		expect(parsed.querySelector('figcaption')?.textContent).toBe('Caption text');
	});
});

describe('absolutizeSrcset', () => {
	test('resolves relative CDN URLs with commas and handles mixed or descriptor-less candidates', () => {
		expect(
			absolutizeSrcset(
				'/cdn-cgi/image/width=400,format=auto/pic.jpg 400w, /cdn-cgi/image/width=800,format=auto/pic.jpg 800w',
				'https://example.com/posts/1'
			)
		).toBe(
			'https://example.com/cdn-cgi/image/width=400,format=auto/pic.jpg 400w, https://example.com/cdn-cgi/image/width=800,format=auto/pic.jpg 800w'
		);

		expect(
			absolutizeSrcset(
				'https://cdn.example.com/a,b.png, https://cdn.example.com/a,b@2x.png 2x',
				'https://example.com/'
			)
		).toBe('https://cdn.example.com/a,b.png, https://cdn.example.com/a,b@2x.png 2x');

		expect(
			absolutizeSrcset(
				'https://cdn.example.com/w_424,c_limit/pic.png',
				'https://example.com/'
			)
		).toBe('https://cdn.example.com/w_424,c_limit/pic.png');

		expect(
			absolutizeSrcset(
				'/img/a.png 400w,/img/b.png 800w',
				'https://example.com/blog/post'
			)
		).toBe('https://example.com/img/a.png 400w, https://example.com/img/b.png 800w');

		expect(
			absolutizeSrcset(
				'data:image/png;base64,iVBORw0KGgo= 1x, /img/hi.png 2x',
				'https://example.com/'
			)
		).toBe('data:image/png;base64,iVBORw0KGgo= 1x, https://example.com/img/hi.png 2x');
	});
});
