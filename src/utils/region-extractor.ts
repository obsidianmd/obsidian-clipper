import { CLIPPER_UI_SELECTOR, serializeChildren } from './dom-utils';

export interface RegionExtractionResult {
	html: string;
	wordCount: number;
	count: number;
}

export interface RegionReaderExtractionOptions {
	title?: string;
	author?: string;
	published?: string;
}

const LAZY_SRC_ATTRS = ['data-src', 'data-lazy-src', 'data-original'] as const;
const LAZY_SRCSET_ATTRS = ['data-srcset', 'data-lazy-srcset'] as const;
const ABSOLUTIZE_SKIP_PREFIXES = ['http://', 'https://', 'data:', 'blob:', '#', 'mailto:', 'tel:'];
const NUMERIC_DIM_RE = /^\d+(?:\.\d+)?(?:px)?$/i;
const MEDIA_SELECTOR = 'img, video, audio, table, pre, svg, iframe, math';
const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';
const PROTECTED_CONTENT_SELECTOR = 'h1, h2, h3, h4, h5, h6, table, pre, blockquote, video, audio, iframe, math';
const SUBTITLE_OR_SUMMARY_SELECTOR = '[class*="subtitle" i], [class*="standfirst" i], [class*="dek" i], [class*="description" i], #article-summary';
const DATE_TEXT_RE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{2,4})?\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|\b(?:GMT|UTC)[+-]?\d*\b/i;
const RELATIVE_TIME_RE = /\b\d+\s+(?:sec|second|min|minute|hour|hr|day|week|month|year)s?\s+ago\b/i;
const READ_TIME_RE = /\b\d+\s*min\s*read\b/i;
const STANDALONE_NOISE_TEXT = new Set(['member-only story', 'listen', 'share', '·']);

function isPlaceholderImageSrc(src: string): boolean {
	const trimmed = src.trim().toLowerCase();
	return (
		!trimmed ||
		trimmed.startsWith('data:image/svg+xml') ||
		trimmed.startsWith('data:image/gif') ||
		/(?:^|\/)blank\.(?:gif|png)(?:\?|#|$)/i.test(trimmed)
	);
}

function wrapOrphanClone(doc: Document, clone: Element): Element {
	const tag = clone.tagName.toUpperCase();
	if (tag === 'TD' || tag === 'TH') {
		const table = doc.createElement('table');
		const tbody = doc.createElement('tbody');
		const tr = doc.createElement('tr');
		tr.appendChild(clone);
		tbody.appendChild(tr);
		table.appendChild(tbody);
		return table;
	}
	if (tag === 'TR') {
		const table = doc.createElement('table');
		const tbody = doc.createElement('tbody');
		tbody.appendChild(clone);
		table.appendChild(tbody);
		return table;
	}
	if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
		const table = doc.createElement('table');
		table.appendChild(clone);
		return table;
	}
	if (tag === 'LI') {
		const ul = doc.createElement('ul');
		ul.appendChild(clone);
		return ul;
	}
	return clone;
}

function materializeShadowStamps(wrapper: Element, doc: Document): void {
	const hosts = Array.from(wrapper.querySelectorAll('[data-defuddle-shadow]'));
	if (hosts.length === 0) return;

	const parser = new DOMParser();
	// Process deepest shadow hosts first so outer hosts don't replace inner ones before expansion.
	for (let i = hosts.length - 1; i >= 0; i--) {
		const host = hosts[i];
		const shadowHtml = host.getAttribute('data-defuddle-shadow');
		host.removeAttribute('data-defuddle-shadow');
		if (!shadowHtml) continue;

		const parsed = parser.parseFromString(shadowHtml, 'text/html');
		parsed.body.querySelectorAll('script, style').forEach(node => node.remove());

		const defaultSlot = parsed.body.querySelector('slot:not([name])');
		if (defaultSlot && host.childNodes.length > 0) {
			defaultSlot.replaceWith(...Array.from(host.childNodes));
		}

		host.replaceChildren(
			...Array.from(parsed.body.childNodes).map(node => doc.importNode(node, true))
		);
	}
}

function normalizeMathNodes(wrapper: Element, doc: Document): void {
	// KaTeX keeps both MathML (.katex-mathml) and visual HTML (.katex-html); drop visual duplicate.
	wrapper.querySelectorAll('.katex-html').forEach(node => node.remove());

	// MathJax v2 stores TeX inside <script type="math/tex">; convert before stripping scripts.
	wrapper.querySelectorAll('script[type^="math/"]').forEach(scriptEl => {
		const tex = (scriptEl.textContent || '').trim();
		if (tex) {
			const typeAttr = scriptEl.getAttribute('type') || '';
			const isDisplay = /mode\s*=\s*display/i.test(typeAttr);
			const span = doc.createElement('span');
			span.textContent = isDisplay ? `$$${tex}$$` : `$${tex}$`;
			scriptEl.replaceWith(span);
		} else {
			scriptEl.remove();
		}
	});
}

function promoteLazyImages(wrapper: Element): void {
	wrapper.querySelectorAll('img').forEach(img => {
		const currentSrc = img.getAttribute('src') || '';
		if (isPlaceholderImageSrc(currentSrc)) {
			for (const attr of LAZY_SRC_ATTRS) {
				const candidate = img.getAttribute(attr);
				if (candidate && !isPlaceholderImageSrc(candidate)) {
					img.setAttribute('src', candidate.trim());
					break;
				}
			}
		}

		if (!img.getAttribute('srcset')) {
			for (const attr of LAZY_SRCSET_ATTRS) {
				const candidate = img.getAttribute(attr);
				if (candidate && candidate.trim()) {
					img.setAttribute('srcset', candidate.trim());
					break;
				}
			}
		}
	});

	wrapper.querySelectorAll('picture source').forEach(source => {
		if (!source.getAttribute('srcset')) {
			for (const attr of LAZY_SRCSET_ATTRS) {
				const candidate = source.getAttribute(attr);
				if (candidate && candidate.trim()) {
					source.setAttribute('srcset', candidate.trim());
					break;
				}
			}
		}
	});
}

function resolveUrlSafely(value: string, baseURI: string): string {
	try {
		return new URL(value, baseURI).href;
	} catch {
		return value;
	}
}

const ASCII_WHITESPACE_RE = /[\t\n\f\r ]/;

export function absolutizeSrcset(srcset: string, baseURI: string): string {
	const results: string[] = [];
	const len = srcset.length;
	let i = 0;

	while (i < len) {
		while (i < len && (ASCII_WHITESPACE_RE.test(srcset[i]) || srcset[i] === ',')) {
			i++;
		}
		if (i >= len) break;

		const urlStart = i;
		while (i < len && !ASCII_WHITESPACE_RE.test(srcset[i])) {
			i++;
		}
		let rawUrl = srcset.slice(urlStart, i);
		let descriptor = '';

		if (rawUrl.endsWith(',')) {
			rawUrl = rawUrl.replace(/,+$/, '');
		} else {
			while (i < len && ASCII_WHITESPACE_RE.test(srcset[i])) {
				i++;
			}
			const descStart = i;
			let parenDepth = 0;
			while (i < len) {
				const ch = srcset[i];
				if (ch === '(') {
					parenDepth++;
				} else if (ch === ')' && parenDepth > 0) {
					parenDepth--;
				} else if (ch === ',' && parenDepth === 0) {
					descriptor = srcset.slice(descStart, i).trim();
					i++;
					break;
				}
				i++;
			}
			if (i >= len && descStart < len && !descriptor) {
				descriptor = srcset.slice(descStart, i).trim();
			}
		}

		if (!rawUrl) continue;

		const resolved = !baseURI || ABSOLUTIZE_SKIP_PREFIXES.some(p => rawUrl.toLowerCase().startsWith(p))
			? rawUrl
			: resolveUrlSafely(rawUrl, baseURI);
		results.push(descriptor ? `${resolved} ${descriptor}` : resolved);
	}

	return results.join(', ');
}

function absolutizeUrls(wrapper: Element, baseURI: string): void {
	if (!baseURI) return;

	wrapper.querySelectorAll('[src], [href], [srcset], [poster]').forEach(element => {
		const srcset = element.getAttribute('srcset');
		if (srcset) {
			const updated = absolutizeSrcset(srcset, baseURI);
			if (updated) {
				element.setAttribute('srcset', updated);
			}
		}

		for (const attr of ['src', 'href', 'poster'] as const) {
			const raw = element.getAttribute(attr);
			if (!raw) continue;
			const value = raw.trim();
			if (!value) continue;

			if (attr === 'href' && /^\s*javascript:/i.test(value)) {
				element.removeAttribute('href');
				continue;
			}

			const lower = value.toLowerCase();
			if (ABSOLUTIZE_SKIP_PREFIXES.some(p => lower.startsWith(p))) {
				continue;
			}

			element.setAttribute(attr, resolveUrlSafely(value, baseURI));
		}
	});
}

/**
 * Filter disconnected nodes, drop elements contained within another selected
 * ancestor, and sort remaining elements in document order.
 */
export function dedupeAndSortElements(elements: Element[]): Element[] {
	const connected: Element[] = [];
	const seen = new Set<Element>();

	for (const el of elements) {
		if (el && el.isConnected && !seen.has(el)) {
			seen.add(el);
			connected.push(el);
		}
	}

	const topLevel = connected.filter(
		el => !connected.some(other => other !== el && other.contains(el))
	);

	topLevel.sort((a, b) => {
		if (a === b) return 0;
		const pos = a.compareDocumentPosition(b);
		if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
		if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
		return 0;
	});

	return topLevel;
}

function normalizeHeadingText(text: string): string {
	return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function preserveLiveSvgDimensions(liveRoot: Element, cloneRoot: Element): void {
	const liveSvgs: Element[] = liveRoot.tagName.toLowerCase() === 'svg'
		? [liveRoot, ...Array.from(liveRoot.querySelectorAll('svg'))]
		: Array.from(liveRoot.querySelectorAll('svg'));
	const cloneSvgs: Element[] = cloneRoot.tagName.toLowerCase() === 'svg'
		? [cloneRoot, ...Array.from(cloneRoot.querySelectorAll('svg'))]
		: Array.from(cloneRoot.querySelectorAll('svg'));

	const pairCount = Math.min(liveSvgs.length, cloneSvgs.length);
	for (let i = 0; i < pairCount; i++) {
		const liveSvg = liveSvgs[i];
		const cloneSvg = cloneSvgs[i];
		const widthAttr = (cloneSvg.getAttribute('width') || '').trim();
		const heightAttr = (cloneSvg.getAttribute('height') || '').trim();
		const hasNumericWidth = NUMERIC_DIM_RE.test(widthAttr);
		const hasNumericHeight = NUMERIC_DIM_RE.test(heightAttr);

		if (hasNumericWidth && hasNumericHeight) continue;

		const rect = typeof liveSvg.getBoundingClientRect === 'function'
			? liveSvg.getBoundingClientRect()
			: { width: 0, height: 0 };

		if (rect.width > 0 && rect.height > 0) {
			if (!hasNumericWidth) {
				cloneSvg.setAttribute('width', String(Math.round(rect.width)));
			}
			if (!hasNumericHeight) {
				cloneSvg.setAttribute('height', String(Math.round(rect.height)));
			}
		} else if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
			const style = window.getComputedStyle(liveSvg);
			if (style.display === 'none' || style.visibility === 'hidden') {
				cloneSvg.remove();
			}
		}
	}
}

function stripInlineEventHandlers(wrapper: Element): void {
	wrapper.querySelectorAll('*').forEach(node => {
		for (const attr of Array.from(node.attributes)) {
			if (/^on/i.test(attr.name)) {
				node.removeAttribute(attr.name);
			}
		}
	});
}

function deduplicateLeadingHeading(wrapper: Element, title: string): void {
	const normalizedTitle = normalizeHeadingText(title);
	if (!normalizedTitle) return;

	const firstH1 = wrapper.querySelector('h1');
	if (!firstH1) return;

	if (normalizeHeadingText(firstH1.textContent || '') !== normalizedTitle) return;

	const testClone = wrapper.cloneNode(true) as Element;
	testClone.querySelector('h1')?.remove();
	const remainingText = (testClone.textContent || '').trim();
	const hasMedia = testClone.querySelector(MEDIA_SELECTOR) !== null;

	if (remainingText.length > 0 || hasMedia) {
		firstH1.remove();
	}
}

function cleanReaderButtons(wrapper: Element): void {
	const buttons = Array.from(wrapper.querySelectorAll('button')).reverse();
	for (const btn of buttons) {
		if (!wrapper.contains(btn)) continue;

		// Preserve clickable media wrapped in a button (e.g. NYT image zoom triggers).
		if (btn.querySelector('img, picture, video, audio, figure') !== null) {
			btn.replaceWith(...Array.from(btn.childNodes));
			continue;
		}

		// Always drop UI chrome buttons inside headings, code blocks, figures, and toolbars.
		if (btn.closest('h1, h2, h3, h4, h5, h6, pre, figure, [role="toolbar"], [aria-label="Post UFI" i]') !== null) {
			btn.remove();
			continue;
		}

		const normalizedText = (btn.textContent || '').replace(/\s+/g, ' ').trim();
		if (normalizedText.length > 40) {
			btn.querySelectorAll('svg').forEach(svg => svg.remove());
			const span = btn.ownerDocument.createElement('span');
			span.replaceChildren(...Array.from(btn.childNodes));
			btn.replaceWith(span);
		} else {
			btn.remove();
		}
	}
}

function isHeadingPermalinkAnchor(anchor: Element): boolean {
	if (anchor.closest('sup[id^="fnref:"]') && (anchor.getAttribute('href') || '').startsWith('#fn:')) {
		return false;
	}
	const href = (anchor.getAttribute('href') || '').trim();
	const title = (anchor.getAttribute('title') || '').toLowerCase();
	const className = (anchor.getAttribute('class') || '').toLowerCase();
	const text = (anchor.textContent || '').trim();

	if (href.startsWith('#')) return true;
	if (title.includes('permalink')) return true;
	if (className.includes('anchor') || className.includes('permalink')) return true;
	if (!text || /^[#¶§🔗\uFEFF]+$/.test(text)) return true;
	return false;
}

function cleanReaderHeadings(wrapper: Element): void {
	const doc = wrapper.ownerDocument;
	for (const heading of Array.from(wrapper.querySelectorAll(HEADING_SELECTOR))) {
		const containers = Array.from(
			heading.querySelectorAll('.header-anchor, .header-anchor-parent, .permalink, .permalink-widget, .anchor-link')
		);
		for (const container of containers) {
			if (!heading.contains(container)) continue;
			const parent = container.parentNode;
			const next = container.nextSibling;
			container.remove();
			if (!(heading.textContent || '').trim() && parent) {
				parent.insertBefore(container, next);
			}
		}

		for (const anchor of Array.from(heading.querySelectorAll('a'))) {
			if (!heading.contains(anchor) || !isHeadingPermalinkAnchor(anchor)) continue;
			const href = (anchor.getAttribute('href') || '').trim();
			const parent = anchor.parentNode;
			const next = anchor.nextSibling;
			anchor.remove();
			if (!(heading.textContent || '').trim() && parent) {
				if (href.startsWith('#')) {
					const frag = doc.createDocumentFragment();
					frag.append(...Array.from(anchor.childNodes));
					parent.insertBefore(frag, next);
				} else {
					parent.insertBefore(anchor, next);
				}
			}
		}

		for (const el of Array.from(heading.querySelectorAll('div, span')).reverse()) {
			if (!(el.textContent || '').trim() && !el.querySelector('math, img, svg, sup')) {
				el.remove();
			}
		}
	}
}

function isSmallAvatarImage(img: Element): boolean {
	const width = parseFloat(img.getAttribute('width') || '');
	const height = parseFloat(img.getAttribute('height') || '');
	if (!Number.isNaN(width) && !Number.isNaN(height)) {
		return width <= 100 && height <= 100;
	}
	if (!Number.isNaN(width) && width <= 100) return true;
	if (!Number.isNaN(height) && height <= 100) return true;
	const alt = img.getAttribute('alt') || '';
	if (/avatar|author/i.test(alt)) return true;
	const sizes = (img.getAttribute('sizes') || '').trim();
	if (/^\d{1,2}px$/i.test(sizes)) return true;
	return Boolean(img.closest('[data-testid="authorPhoto"], [class*="avatar" i], [class*="byline" i]'));
}

function hasProtectedContent(el: Element): boolean {
	if (el.matches(PROTECTED_CONTENT_SELECTOR) || el.querySelector(PROTECTED_CONTENT_SELECTOR) !== null) {
		return true;
	}
	if (el.matches(SUBTITLE_OR_SUMMARY_SELECTOR) || el.querySelector(SUBTITLE_OR_SUMMARY_SELECTOR) !== null) {
		return true;
	}
	const paragraphs = el.tagName === 'P' ? [el] : Array.from(el.querySelectorAll('p'));
	for (const p of paragraphs) {
		if ((p.textContent || '').replace(/\s+/g, ' ').trim().length >= 80) {
			return true;
		}
	}
	const images = el.tagName === 'IMG' ? [el] : Array.from(el.querySelectorAll('img'));
	for (const img of images) {
		if (!isSmallAvatarImage(img)) {
			return true;
		}
	}
	return false;
}

function safeRemove(el: Element, wrapper: Element): boolean {
	if (!wrapper.contains(el) || el === wrapper || el.classList.contains('obsidian-reader-region')) {
		return false;
	}
	if (hasProtectedContent(el)) {
		return false;
	}
	const parent = el.parentNode;
	const next = el.nextSibling;
	el.remove();
	const remainingText = (wrapper.textContent || '').trim();
	const remainingMedia = wrapper.querySelector(MEDIA_SELECTOR) !== null;
	if (!remainingText && !remainingMedia) {
		if (parent) {
			parent.insertBefore(el, next);
		}
		return false;
	}
	return true;
}

function findFirstBodyBoundary(wrapper: Element): Element | null {
	const candidates = Array.from(wrapper.querySelectorAll('p, table, pre, blockquote'));
	for (const candidate of candidates) {
		if (candidate.closest(SUBTITLE_OR_SUMMARY_SELECTOR)) continue;
		if (candidate.closest('[class*="byline" i], [class*="comment" i]')) continue;
		if (candidate.tagName !== 'P') return candidate;
		const text = (candidate.textContent || '').replace(/\s+/g, ' ').trim();
		if (text.length >= 80) return candidate;
	}
	for (const candidate of candidates) {
		if (candidate.tagName !== 'P') continue;
		if (candidate.closest(SUBTITLE_OR_SUMMARY_SELECTOR)) continue;
		if (candidate.closest('[class*="byline" i], [class*="comment" i]')) continue;
		const text = (candidate.textContent || '').replace(/\s+/g, ' ').trim();
		if (text.length >= 25 && !DATE_TEXT_RE.test(text) && !RELATIVE_TIME_RE.test(text)) {
			return candidate;
		}
	}
	return null;
}

function isInLeadingSection(el: Element, boundary: Element | null): boolean {
	if (!boundary) return true;
	if (el === boundary || el.contains(boundary)) return false;
	return (el.compareDocumentPosition(boundary) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

function hasMetadataCue(el: Element, authorNames: string[]): boolean {
	const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
	const lower = text.toLowerCase();
	if (el.querySelector('time, [datetime], [class*="date" i], [class*="author" i], [class*="breadcrumb" i]') !== null) {
		return true;
	}
	if (DATE_TEXT_RE.test(text) || RELATIVE_TIME_RE.test(text) || READ_TIME_RE.test(text)) {
		return true;
	}
	for (const img of Array.from(el.querySelectorAll('img'))) {
		if (isSmallAvatarImage(img)) return true;
	}
	return authorNames.some(author => lower === author || lower === `by ${author}`);
}

function cleanReaderBylineAndChrome(wrapper: Element, options: RegionReaderExtractionOptions): void {
	const explicitChromeSelector = [
		'[aria-label="Post UFI" i]',
		'[data-component-name="SubscribeWidgetToDOM"]',
		'[data-component-name="ButtonCreateButton"]',
		'[data-component-name="DigestPostEmbed"]',
		'[data-testid="share-tools"]',
		'[data-testid*="Clap"]',
		'[data-testid*="Bookmark"]',
		'[data-testid*="Share"]',
		'[data-testid*="Response"]',
		'.social_pin',
		'[class*="share-bar" i]',
		'[class*="share-tools" i]',
		'[class*="share-box" i]',
		'[class*="social-share" i]',
		'[class*="post-ufi" i]',
	].join(', ');

	for (const el of Array.from(wrapper.querySelectorAll(explicitChromeSelector))) {
		if (el.closest('[class*="comment" i]')) continue;
		safeRemove(el, wrapper);
	}

	const authorNames = (options.author || '')
		.split(/,\s*/)
		.map(name => name.replace(/\s+/g, ' ').trim().toLowerCase())
		.filter(name => name.length >= 3);

	let boundary = findFirstBodyBoundary(wrapper);
	const hasArticleBodyOrMedia = Boolean(boundary) || hasProtectedContent(wrapper);

	const explicitBylineSelector = [
		'[class*="byline" i]',
		'[data-testid="authorPhoto"]',
		'[data-testid="authorName"]',
		'[data-testid="storyReadTime"]',
		'[data-testid="storyPublishDate"]',
		'.header-content',
		'.entry-meta',
		'.post-meta',
		'.article-meta',
	].join(', ');

	if (hasArticleBodyOrMedia) {
		for (const el of Array.from(wrapper.querySelectorAll(explicitBylineSelector))) {
			if (!wrapper.contains(el) || el.closest('[class*="comment" i]')) continue;
			if (!isInLeadingSection(el, boundary)) continue;
			const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
			if (text.length > 160) continue;
			if (el.matches('.header-content, .entry-meta, .post-meta, .article-meta') && !hasMetadataCue(el, authorNames)) {
				continue;
			}
			safeRemove(el, wrapper);
		}

		if (authorNames.length > 0) {
			boundary = findFirstBodyBoundary(wrapper);
			const candidates = Array.from(wrapper.querySelectorAll('div, span, p, a, address')).reverse();
			for (const el of candidates) {
				if (!wrapper.contains(el) || el.closest('[class*="comment" i]')) continue;
				if (!isInLeadingSection(el, boundary)) continue;
				const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
				if (!text || text.length > 140) continue;
				const lower = text.toLowerCase();
				if (!authorNames.some(author => lower.includes(author))) continue;
				if (!hasMetadataCue(el, authorNames)) continue;

				let target: Element = el;
				while (
					target.parentElement &&
					target.parentElement !== wrapper &&
					!target.parentElement.classList.contains('obsidian-reader-region')
				) {
					const parent = target.parentElement;
					if (parent.closest('[class*="comment" i]') || !isInLeadingSection(parent, boundary)) break;
					if (hasProtectedContent(parent)) break;
					const parentText = (parent.textContent || '').replace(/\s+/g, ' ').trim();
					if (parentText.length > 140) break;

					let hasProseSibling = false;
					for (const sib of Array.from(parent.children)) {
						if (sib === target) continue;
						const sibText = (sib.textContent || '').replace(/\s+/g, ' ').trim();
						if (!sibText) continue;
						const wordCount = sibText.split(/\s+/).length;
						if (wordCount >= 4 && !hasMetadataCue(sib, authorNames)) {
							hasProseSibling = true;
							break;
						}
					}
					if (hasProseSibling) break;
					target = parent;
				}

				safeRemove(target, wrapper);
			}
		}

		boundary = findFirstBodyBoundary(wrapper);
		for (const el of Array.from(wrapper.querySelectorAll('span, div, p')).reverse()) {
			if (!wrapper.contains(el) || el.closest('[class*="comment" i]')) continue;
			if (!isInLeadingSection(el, boundary)) continue;
			if (el.querySelector(MEDIA_SELECTOR) !== null) continue;
			const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
			if (text.length <= 30 && STANDALONE_NOISE_TEXT.has(text.toLowerCase())) {
				safeRemove(el, wrapper);
			}
		}
	}

	for (const el of Array.from(wrapper.querySelectorAll('div, span, section, header, ul, ol')).reverse()) {
		if (!wrapper.contains(el) || el === wrapper || el.classList.contains('obsidian-reader-region')) continue;
		if (!(el.textContent || '').trim() && !el.querySelector('img, picture, video, audio, svg, iframe, table, pre, math, hr, br')) {
			el.remove();
		}
	}
}

function buildSanitizedRegions(
	elements: Element[],
	baseURI: string,
	forReader: boolean,
	options: RegionReaderExtractionOptions = {}
): RegionExtractionResult {
	const normalized = dedupeAndSortElements(elements);
	if (normalized.length === 0) {
		return { html: '', wordCount: 0, count: 0 };
	}

	const doc = normalized[0].ownerDocument;
	const wrapper = doc.createElement('div');
	const multiRegionReader = forReader && normalized.length > 1;

	for (const el of normalized) {
		const clone = el.cloneNode(true) as Element;
		const wrapped = wrapOrphanClone(doc, clone);
		if (multiRegionReader) {
			const group = doc.createElement('div');
			group.className = 'obsidian-reader-region';
			group.appendChild(wrapped);
			wrapper.appendChild(group);
		} else {
			wrapper.appendChild(wrapped);
		}
		if (forReader) {
			preserveLiveSvgDimensions(el, clone);
		}
	}

	materializeShadowStamps(wrapper, doc);
	wrapper.querySelectorAll(CLIPPER_UI_SELECTOR).forEach(node => node.remove());
	normalizeMathNodes(wrapper, doc);
	const tagsToStrip = forReader ? 'script, style, noscript, meta, link, title' : 'script, style, noscript';
	wrapper.querySelectorAll(tagsToStrip).forEach(node => node.remove());

	// Remove copy buttons and line-number gutters injected inside code blocks.
	wrapper
		.querySelectorAll('pre button, pre .hljs-ln-numbers, pre .line-numbers-rows, pre .copy-code-button')
		.forEach(node => node.remove());

	if (forReader) {
		cleanReaderButtons(wrapper);
		cleanReaderHeadings(wrapper);
	}

	// Strip inline styles (keeping MathML styling intact if any).
	wrapper.querySelectorAll('[style]').forEach(node => {
		if (!node.closest('math')) {
			node.removeAttribute('style');
		}
	});

	stripInlineEventHandlers(wrapper);
	promoteLazyImages(wrapper);
	absolutizeUrls(wrapper, baseURI);

	if (forReader && options.title) {
		deduplicateLeadingHeading(wrapper, options.title);
	}

	if (forReader) {
		cleanReaderBylineAndChrome(wrapper, options);
	}

	const plainText = (wrapper.textContent || '').trim();
	const wordCount = plainText ? plainText.split(/\s+/).length : 0;

	return {
		html: serializeChildren(wrapper),
		wordCount,
		count: normalized.length,
	};
}

/**
 * Clone and sanitize user-picked DOM regions into clean HTML ready for
 * Markdown conversion without mutating the live page.
 */
export function extractRegionsHtml(elements: Element[], baseURI: string): RegionExtractionResult {
	return buildSanitizedRegions(elements, baseURI, false);
}

/**
 * Clone and sanitize user-picked DOM regions for Reader Mode rendering,
 * preserving inline SVG dimensions and separating multiple regions.
 */
export function extractRegionsHtmlForReader(
	elements: Element[],
	baseURI: string,
	options: RegionReaderExtractionOptions = {}
): RegionExtractionResult {
	return buildSanitizedRegions(elements, baseURI, true, options);
}
