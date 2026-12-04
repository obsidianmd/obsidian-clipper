import { CLIPPER_UI_SELECTOR, serializeChildren } from './dom-utils';

export interface RegionExtractionResult {
	html: string;
	wordCount: number;
	count: number;
}

const LAZY_SRC_ATTRS = ['data-src', 'data-lazy-src', 'data-original'] as const;
const LAZY_SRCSET_ATTRS = ['data-srcset', 'data-lazy-srcset'] as const;
const ABSOLUTIZE_SKIP_PREFIXES = ['http://', 'https://', 'data:', 'blob:', '#', 'mailto:', 'tel:'];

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

function absolutizeUrls(wrapper: Element, baseURI: string): void {
	if (!baseURI) return;

	wrapper.querySelectorAll('[src], [href], [srcset], [poster]').forEach(element => {
		const srcset = element.getAttribute('srcset');
		if (srcset) {
			const updated = srcset
				.split(',')
				.map(entry => {
					const trimmed = entry.trim();
					if (!trimmed) return '';
					const parts = trimmed.split(/\s+/);
					const url = parts[0];
					const descriptor = parts.slice(1).join(' ');
					const resolved = ABSOLUTIZE_SKIP_PREFIXES.some(p => url.toLowerCase().startsWith(p))
						? url
						: resolveUrlSafely(url, baseURI);
					return descriptor ? `${resolved} ${descriptor}` : resolved;
				})
				.filter(Boolean)
				.join(', ');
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

/**
 * Clone and sanitize user-picked DOM regions into clean HTML ready for
 * Markdown conversion without mutating the live page.
 */
export function extractRegionsHtml(elements: Element[], baseURI: string): RegionExtractionResult {
	const normalized = dedupeAndSortElements(elements);
	if (normalized.length === 0) {
		return { html: '', wordCount: 0, count: 0 };
	}

	const doc = normalized[0].ownerDocument;
	const wrapper = doc.createElement('div');

	for (const el of normalized) {
		const clone = el.cloneNode(true) as Element;
		wrapper.appendChild(wrapOrphanClone(doc, clone));
	}

	materializeShadowStamps(wrapper, doc);
	wrapper.querySelectorAll(CLIPPER_UI_SELECTOR).forEach(node => node.remove());
	normalizeMathNodes(wrapper, doc);
	wrapper.querySelectorAll('script, style, noscript').forEach(node => node.remove());

	// Remove copy buttons and line-number gutters injected inside code blocks.
	wrapper
		.querySelectorAll('pre button, pre .hljs-ln-numbers, pre .line-numbers-rows, pre .copy-code-button')
		.forEach(node => node.remove());

	// Strip inline styles (keeping MathML styling intact if any).
	wrapper.querySelectorAll('[style]').forEach(node => {
		if (!node.closest('math')) {
			node.removeAttribute('style');
		}
	});

	promoteLazyImages(wrapper);
	absolutizeUrls(wrapper, baseURI);

	const plainText = (wrapper.textContent || '').trim();
	const wordCount = plainText ? plainText.split(/\s+/).length : 0;

	return {
		html: serializeChildren(wrapper),
		wordCount,
		count: normalized.length,
	};
}
