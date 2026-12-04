export const CLIPPER_UI_SELECTOR = [
	'#obsidian-clipper-container',
	'#obsidian-clipper-iframe',
	'.obsidian-clipper-resize-handle',
	'.obsidian-highlighter-menu',
	'.obsidian-highlight-overlay',
	'.obsidian-highlight-delete',
	'.obsidian-selection-action',
	'.obsidian-region-picker-menu',
	'.obsidian-region-hover-overlay',
	'.obsidian-region-selected-overlay',
	'.obsidian-region-label',
	'.obsidian-reader-settings',
	'.obsidian-reader-nav',
	'.obsidian-reader-outline',
	'.obsidian-reader-outline-overlay',
	'.obsidian-reader-clip-dropdown',
	'.obsidian-reader-loading',
	'.obsidian-reader-error',
].join(', ');

export interface SVGConfig {
	width?: string;
	height?: string;
	viewBox?: string;
	className?: string;
	paths?: string[];
	lines?: Array<{ x1: string; y1: string; x2: string; y2: string }>;
	rects?: Array<{ x: string; y: string; width: string; height: string; rx?: string; ry?: string }>;
}

export function createSVG(config: SVGConfig): SVGElement {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

	if (config.width) svg.setAttribute('width', config.width);
	if (config.height) svg.setAttribute('height', config.height);
	if (config.viewBox) svg.setAttribute('viewBox', config.viewBox);
	if (config.className) svg.setAttribute('class', config.className);

	svg.setAttribute('fill', 'none');
	svg.setAttribute('stroke', 'currentColor');
	svg.setAttribute('stroke-width', '2');
	svg.setAttribute('stroke-linecap', 'round');
	svg.setAttribute('stroke-linejoin', 'round');

	if (config.paths) {
		config.paths.forEach(pathData => {
			const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
			path.setAttribute('d', pathData);
			svg.appendChild(path);
		});
	}

	if (config.lines) {
		config.lines.forEach(lineData => {
			const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
			line.setAttribute('x1', lineData.x1);
			line.setAttribute('y1', lineData.y1);
			line.setAttribute('x2', lineData.x2);
			line.setAttribute('y2', lineData.y2);
			svg.appendChild(line);
		});
	}

	if (config.rects) {
		config.rects.forEach(rectData => {
			const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
			rect.setAttribute('x', rectData.x);
			rect.setAttribute('y', rectData.y);
			rect.setAttribute('width', rectData.width);
			rect.setAttribute('height', rectData.height);
			if (rectData.rx) rect.setAttribute('rx', rectData.rx);
			if (rectData.ry) rect.setAttribute('ry', rectData.ry);
			svg.appendChild(rect);
		});
	}

	return svg;
}

export function createElementWithClass(tagName: string, className: string): HTMLElement {
	const element = document.createElement(tagName);
	element.className = className;
	return element;
}

export function createElementWithHTML(tagName: string, htmlContent: string, attributes: Record<string, string> = {}): HTMLElement {
	const element = document.createElement(tagName);
	if (htmlContent) {
		setElementHTML(element, htmlContent);
	}
	Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
	return element;
}

export function setElementHTML(element: Element, html: string): void {
	const parsed = new DOMParser().parseFromString(html, 'text/html');
	element.replaceChildren(...Array.from(parsed.body.childNodes));
}

export function setSVGChildren(svgElement: Element, markup: string): void {
	const doc = new DOMParser()
		.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml');
	const tempSvg = doc.documentElement;
	svgElement.replaceChildren(
		...Array.from(tempSvg.childNodes).map(n => svgElement.ownerDocument.importNode(n, true))
	);
}

export function serializeChildren(element: Element): string {
	return Array.from(element.childNodes).map(node => {
		if (node.nodeType === Node.ELEMENT_NODE) return (node as Element).outerHTML;
		if (node.nodeType === Node.TEXT_NODE) {
			return (node.textContent ?? '')
				.replace(/&/g, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;');
		}
		if (node.nodeType === Node.COMMENT_NODE) {
			return `<!--${node.textContent ?? ''}-->`;
		}
		return '';
	}).join('');
}

export function createOption(value: string, text: string): HTMLOptionElement {
	const option = document.createElement('option');
	option.value = value;
	option.textContent = text;
	return option;
}

export function getElementXPath(element: Node): string {
	if (element.nodeType === Node.DOCUMENT_NODE) return '';
	if (element.nodeType !== Node.ELEMENT_NODE) {
		return getElementXPath(element.parentNode!);
	}

	let ix = 0;
	const siblings = element.parentNode?.childNodes || [];
	for (let i = 0; i < siblings.length; i++) {
		const sibling = siblings[i];
		if (sibling === element) {
			return getElementXPath(element.parentNode!) + '/' + (element as Element).tagName.toLowerCase() + '[' + (ix + 1) + ']';
		}
		if (sibling.nodeType === Node.ELEMENT_NODE && (sibling as Element).tagName === (element as Element).tagName) {
			ix++;
		}
	}
	return '';
}

export function getElementByXPath(xpath: string): Element | null {
	return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as Element | null;
}

export function isDarkColor(color: string): boolean {
	// Convert the color to RGB
	const rgb = color.match(/\d+/g);
	if (!rgb || rgb.length < 3) return false;

	// Calculate the perceived brightness
	const brightness = (parseInt(rgb[0]) * 299 + parseInt(rgb[1]) * 587 + parseInt(rgb[2]) * 114) / 1000;

	// Return true if the brightness is below 128 (assuming 0-255 range)
	return brightness < 128;
}

export function wrapElementWithMark(element: Element): void {
	const mark = document.createElement('mark');

	while (element.firstChild) {
		mark.appendChild(element.firstChild);
	}
	
	element.appendChild(mark);
}

export function wrapTextWithMark(element: Element, highlight: { startOffset: number; endOffset: number }): void {
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	let currentOffset = 0;
	let startNode = null;
	let endNode = null;
	let startOffset = 0;
	let endOffset = 0;
	
	let node;
	while (node = walker.nextNode() as Text) {
		const length = node.length;
		
		if (!startNode && currentOffset + length > highlight.startOffset) {
			startNode = node;
			startOffset = highlight.startOffset - currentOffset;
		}
		
		if (!endNode && currentOffset + length >= highlight.endOffset) {
			endNode = node;
			endOffset = highlight.endOffset - currentOffset;
			break;
		}
		
		currentOffset += length;
	}
	
	if (startNode && endNode) {
		const range = document.createRange();
		range.setStart(startNode, startOffset);
		range.setEnd(endNode, endOffset);
		
		const mark = document.createElement('mark');
		range.surroundContents(mark);
	}
}