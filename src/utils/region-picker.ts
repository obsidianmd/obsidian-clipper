import { CLIPPER_UI_SELECTOR, createSVG } from './dom-utils';
import { dedupeAndSortElements } from './region-extractor';
import { addBrowserClassToHtml } from './browser-detection';

export interface RegionPickerCallbacks {
	onClip?: () => void | Promise<void>;
	onRead?: () => void | Promise<void>;
	onCopyMarkdown?: () => Promise<boolean>;
	onExit?: () => void;
	onSelectionChange?: (count: number) => void;
}

export interface EnterRegionPickerOptions extends RegionPickerCallbacks {
	initialTarget?: Element | null;
}

export interface ExitRegionPickerOptions {
	keepSelection?: boolean;
	notify?: boolean;
}

const NON_CONTENT_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'BR', 'WBR']);

let active = false;
let hoveredElement: Element | null = null;
let hoveredCrossOrigin = false;
let descendStack: Element[] = [];
let selectedElements: Element[] = [];
let sessionSnapshot: Element[] = [];
let undoStack: Element[][] = [];
let callbacks: RegionPickerCallbacks = {};

let hoverOverlay: HTMLDivElement | null = null;
let selectedOverlays: HTMLDivElement[] = [];
let menuElement: HTMLDivElement | null = null;

let pendingPointerX = 0;
let pendingPointerY = 0;
let hoverRafId: number | null = null;
let syncRafId: number | null = null;
let listenersAttached = false;

function isClipperInteractiveTarget(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	return Boolean(target.closest('.obsidian-region-picker-menu, #obsidian-clipper-container'));
}

function isCrossOriginIframe(el: Element): boolean {
	if (el.tagName.toUpperCase() !== 'IFRAME') return false;
	try {
		const doc = (el as HTMLIFrameElement).contentDocument;
		return !doc || !doc.body;
	} catch {
		return true;
	}
}

function filterPickableElement(el: Element | null): Element | null {
	if (!el || !el.isConnected) return null;
	if (el === document.documentElement || el === document.body) return null;
	if (el.closest(CLIPPER_UI_SELECTOR)) return null;
	if (NON_CONTENT_TAGS.has(el.tagName.toUpperCase())) {
		return filterPickableElement(el.parentElement);
	}
	return el;
}

function findPickableElementAtPoint(clientX: number, clientY: number): Element | null {
	if (typeof document.elementFromPoint !== 'function') return null;
	const hit = document.elementFromPoint(clientX, clientY);
	return filterPickableElement(hit);
}

function findFirstPickableChild(el: Element): Element | null {
	for (const child of Array.from(el.children)) {
		if (child.closest(CLIPPER_UI_SELECTOR)) continue;
		if (NON_CONTENT_TAGS.has(child.tagName.toUpperCase())) continue;
		return child;
	}
	return null;
}

function findAdjacentPickableSibling(el: Element, direction: 'prev' | 'next'): Element | null {
	let cursor: Element | null = direction === 'prev' ? el.previousElementSibling : el.nextElementSibling;
	while (cursor) {
		if (!cursor.closest(CLIPPER_UI_SELECTOR) && !NON_CONTENT_TAGS.has(cursor.tagName.toUpperCase())) {
			return cursor;
		}
		cursor = direction === 'prev' ? cursor.previousElementSibling : cursor.nextElementSibling;
	}
	return null;
}

function formatElementBadge(el: Element, rect: DOMRect, crossOrigin: boolean): string {
	const tag = el.tagName.toLowerCase();
	if (crossOrigin) {
		return `${tag} (cross-origin)`;
	}
	let identifier = '';
	if (el.id) {
		identifier = `#${el.id}`;
	} else if (el.classList && el.classList.length > 0) {
		const classes = Array.from(el.classList)
			.filter(c => !c.startsWith('obsidian-'))
			.slice(0, 2)
			.join('.');
		if (classes) {
			identifier = `.${classes}`;
		}
	}
	const labelBase = `${tag}${identifier}`;
	const truncated = labelBase.length > 32 ? `${labelBase.slice(0, 29)}…` : labelBase;
	const w = Math.round(rect.width);
	const h = Math.round(rect.height);
	return w > 0 || h > 0 ? `${truncated} · ${w}×${h}` : truncated;
}

function positionOverlay(overlay: HTMLDivElement, el: Element, labelText: string): void {
	const rect = el.getBoundingClientRect();
	overlay.style.top = `${rect.top}px`;
	overlay.style.left = `${rect.left}px`;
	overlay.style.width = `${rect.width}px`;
	overlay.style.height = `${rect.height}px`;

	const label = overlay.firstElementChild as HTMLElement | null;
	if (label) {
		label.textContent = labelText;
		label.classList.toggle('is-inside', rect.top < 26);
	}
}

function renderHoverOverlay(): void {
	if (!active || !hoveredElement || !hoveredElement.isConnected) {
		if (hoverOverlay) {
			hoverOverlay.remove();
			hoverOverlay = null;
		}
		return;
	}

	if (!hoverOverlay) {
		hoverOverlay = document.createElement('div');
		hoverOverlay.className = 'obsidian-region-hover-overlay';
		const label = document.createElement('span');
		label.className = 'obsidian-region-label';
		hoverOverlay.appendChild(label);
		document.body.appendChild(hoverOverlay);
	}

	hoverOverlay.classList.toggle('is-warning', hoveredCrossOrigin);
	const rect = hoveredElement.getBoundingClientRect();
	positionOverlay(hoverOverlay, hoveredElement, formatElementBadge(hoveredElement, rect, hoveredCrossOrigin));
}

function clearSelectedOverlays(): void {
	for (const overlay of selectedOverlays) {
		overlay.remove();
	}
	selectedOverlays = [];
}

function renderSelectedOverlays(): void {
	clearSelectedOverlays();
	if (!active) return;

	pruneDisconnectedSelections();
	selectedElements.forEach((el, idx) => {
		const overlay = document.createElement('div');
		overlay.className = 'obsidian-region-selected-overlay';
		const label = document.createElement('span');
		label.className = 'obsidian-region-label';
		overlay.appendChild(label);
		document.body.appendChild(overlay);
		selectedOverlays.push(overlay);

		const badgeText = selectedElements.length > 1
			? `#${idx + 1} · ${el.tagName.toLowerCase()}`
			: el.tagName.toLowerCase();
		positionOverlay(overlay, el, badgeText);
	});
}

function syncAllOverlays(): void {
	renderHoverOverlay();
	renderSelectedOverlays();
}

function scheduleOverlaySync(): void {
	if (!active || syncRafId !== null) return;
	let completed = false;
	const id = requestAnimationFrame(() => {
		completed = true;
		syncRafId = null;
		syncAllOverlays();
	});
	if (!completed) {
		syncRafId = id;
	}
}

function pruneDisconnectedSelections(): void {
	selectedElements = dedupeAndSortElements(selectedElements);
}

function setHoveredElement(el: Element | null): void {
	hoveredElement = el;
	hoveredCrossOrigin = el ? isCrossOriginIframe(el) : false;
	renderHoverOverlay();
}

function canNarrowSelection(): boolean {
	if (descendStack.length > 0) return true;
	if (selectedElements.length > 0) {
		const target = selectedElements[selectedElements.length - 1];
		return findFirstPickableChild(target) !== null;
	}
	if (hoveredElement) {
		return findFirstPickableChild(hoveredElement) !== null;
	}
	return false;
}

function bindActionButton(btn: HTMLButtonElement, handler: (e: Event) => void): void {
	btn.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		handler(e);
	});
	btn.addEventListener('touchend', (e) => {
		e.preventDefault();
		e.stopPropagation();
		handler(e);
	});
}

function renderMenu(): void {
	if (!active) {
		removeMenu();
		return;
	}

	if (!menuElement) {
		menuElement = document.createElement('div');
		menuElement.className = 'obsidian-region-picker-menu';
		document.body.appendChild(menuElement);
	}

	menuElement.textContent = '';
	const count = selectedElements.length;

	if (count > 0) {
		const clipBtn = document.createElement('button');
		clipBtn.id = 'obsidian-region-clip';
		clipBtn.className = 'mod-cta';
		clipBtn.type = 'button';
		clipBtn.textContent = count === 1 ? 'Clip region' : `Clip ${count} regions`;
		bindActionButton(clipBtn, () => {
			void confirmAndClip();
		});
		menuElement.appendChild(clipBtn);

		const readBtn = document.createElement('button');
		readBtn.id = 'obsidian-region-read';
		readBtn.type = 'button';
		const readLabel = count === 1 ? 'Read region (R)' : `Read ${count} regions (R)`;
		readBtn.title = readLabel;
		readBtn.setAttribute('aria-label', readLabel);
		readBtn.appendChild(createSVG({
			width: '16',
			height: '16',
			viewBox: '0 0 24 24',
			className: 'lucide lucide-book-open',
			paths: [
				'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z',
				'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z',
			],
		}));
		const readBtnText = document.createElement('span');
		readBtnText.className = 'obsidian-region-btn-label';
		readBtnText.textContent = 'Read';
		readBtn.appendChild(readBtnText);
		bindActionButton(readBtn, () => {
			void confirmAndRead();
		});
		menuElement.appendChild(readBtn);

		const expandBtn = document.createElement('button');
		expandBtn.id = 'obsidian-region-expand';
		expandBtn.type = 'button';
		expandBtn.title = 'Expand to parent (↑)';
		const lastSelected = selectedElements[selectedElements.length - 1];
		const canExpand = Boolean(
			lastSelected?.parentElement &&
			lastSelected.parentElement !== document.body &&
			lastSelected.parentElement !== document.documentElement
		);
		expandBtn.disabled = !canExpand;
		expandBtn.classList.toggle('is-disabled', !canExpand);
		expandBtn.appendChild(createSVG({
			width: '16',
			height: '16',
			viewBox: '0 0 24 24',
			className: 'lucide lucide-arrow-up',
			paths: ['m5 12 7-7 7 7', 'M12 19V5'],
		}));
		bindActionButton(expandBtn, () => {
			expandLastSelected();
		});
		menuElement.appendChild(expandBtn);

		const narrowBtn = document.createElement('button');
		narrowBtn.id = 'obsidian-region-narrow';
		narrowBtn.type = 'button';
		narrowBtn.title = 'Narrow selection (↓)';
		const canNarrow = canNarrowSelection();
		narrowBtn.disabled = !canNarrow;
		narrowBtn.classList.toggle('is-disabled', !canNarrow);
		narrowBtn.appendChild(createSVG({
			width: '16',
			height: '16',
			viewBox: '0 0 24 24',
			className: 'lucide lucide-arrow-down',
			paths: ['M12 5v14', 'm19 12-7 7-7-7'],
		}));
		bindActionButton(narrowBtn, () => {
			narrowLastSelected();
		});
		menuElement.appendChild(narrowBtn);

		const copyBtn = document.createElement('button');
		copyBtn.id = 'obsidian-region-copy';
		copyBtn.type = 'button';
		copyBtn.title = 'Copy Markdown';
		const copySvg = createSVG({
			width: '16',
			height: '16',
			viewBox: '0 0 24 24',
			className: 'lucide lucide-copy',
			rects: [{ x: '8', y: '8', width: '14', height: '14', rx: '2', ry: '2' }],
			paths: ['M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
		});
		copyBtn.appendChild(copySvg);
		bindActionButton(copyBtn, async () => {
			if (!callbacks.onCopyMarkdown) return;
			const ok = await callbacks.onCopyMarkdown();
			if (ok && copyBtn.isConnected) {
				copyBtn.textContent = '';
				copyBtn.appendChild(createSVG({
					width: '16',
					height: '16',
					viewBox: '0 0 24 24',
					className: 'lucide lucide-check',
					paths: ['M20 6 9 17l-5-5'],
				}));
			}
		});
		menuElement.appendChild(copyBtn);

		const clearBtn = document.createElement('button');
		clearBtn.id = 'obsidian-region-clear';
		clearBtn.type = 'button';
		clearBtn.title = 'Clear selection';
		clearBtn.textContent = `${count} `;
		clearBtn.appendChild(createSVG({
			width: '16',
			height: '16',
			viewBox: '0 0 24 24',
			className: 'lucide lucide-trash-2',
			paths: [
				'M3 6h18',
				'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6',
				'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2',
			],
			lines: [
				{ x1: '10', y1: '11', x2: '10', y2: '17' },
				{ x1: '14', y1: '11', x2: '14', y2: '17' },
			],
		}));
		bindActionButton(clearBtn, () => {
			clearPickedRegions(true);
		});
		menuElement.appendChild(clearBtn);
	} else {
		const hint = document.createElement('span');
		hint.className = 'obsidian-region-hint';
		hint.textContent = 'Click to select region · ↑/↓ adjust';
		menuElement.appendChild(hint);
	}

	const exitBtn = document.createElement('button');
	exitBtn.id = 'obsidian-region-exit';
	exitBtn.type = 'button';
	exitBtn.title = 'Exit (Esc)';
	exitBtn.appendChild(createSVG({
		width: '16',
		height: '16',
		viewBox: '0 0 24 24',
		className: 'lucide lucide-x',
		paths: ['M18 6 6 18', 'm6 6 12 12'],
	}));
	bindActionButton(exitBtn, () => {
		cancelAndExit();
	});
	menuElement.appendChild(exitBtn);
}

function removeMenu(): void {
	if (menuElement) {
		menuElement.remove();
		menuElement = null;
	}
}

function commitSelection(nextElements: Element[], notify: boolean = true): void {
	undoStack.push([...selectedElements]);
	selectedElements = dedupeAndSortElements(nextElements);
	renderSelectedOverlays();
	renderMenu();
	if (notify) {
		callbacks.onSelectionChange?.(selectedElements.length);
	}
}

function toggleSelectElement(el: Element | null): void {
	const candidate = filterPickableElement(el);
	if (!candidate || isCrossOriginIframe(candidate)) return;

	descendStack = [];

	if (selectedElements.includes(candidate)) {
		commitSelection(selectedElements.filter(item => item !== candidate));
		return;
	}

	// If clicking inside an already-selected ancestor, narrow to the clicked element.
	const hasSelectedAncestor = selectedElements.some(existing => existing.contains(candidate));
	if (hasSelectedAncestor) {
		const replaced = selectedElements.filter(existing => !existing.contains(candidate));
		replaced.push(candidate);
		commitSelection(replaced);
		return;
	}

	// Otherwise remove any selected descendants subsumed by this element and add it.
	const filtered = selectedElements.filter(existing => !candidate.contains(existing));
	filtered.push(candidate);
	commitSelection(filtered);
}

function expandLastSelected(): void {
	if (selectedElements.length === 0) return;
	const target = selectedElements[selectedElements.length - 1];
	const parent = filterPickableElement(target.parentElement);
	if (!parent) return;

	descendStack.push(target);
	const next = selectedElements.filter(el => el !== target && !parent.contains(el));
	next.push(parent);
	commitSelection(next);
}

function narrowLastSelected(): void {
	if (selectedElements.length === 0) return;
	const target = selectedElements[selectedElements.length - 1];

	let child: Element | null = null;
	while (descendStack.length > 0) {
		const popped = descendStack.pop()!;
		if (popped.isConnected && target.contains(popped) && popped !== target) {
			child = popped;
			break;
		}
	}
	if (!child) {
		child = findFirstPickableChild(target);
	}
	if (!child) return;

	const next = selectedElements.filter(el => el !== target);
	next.push(child);
	commitSelection(next);
}

function expandHover(): void {
	if (!hoveredElement) {
		if (selectedElements.length > 0) {
			expandLastSelected();
		}
		return;
	}
	const parent = filterPickableElement(hoveredElement.parentElement);
	if (!parent) return;
	descendStack.push(hoveredElement);
	setHoveredElement(parent);
}

function narrowHover(): void {
	if (!hoveredElement) {
		if (selectedElements.length > 0) {
			narrowLastSelected();
		}
		return;
	}
	let child: Element | null = null;
	while (descendStack.length > 0) {
		const popped = descendStack.pop()!;
		if (popped.isConnected && hoveredElement.contains(popped) && popped !== hoveredElement) {
			child = popped;
			break;
		}
	}
	if (!child) {
		child = findFirstPickableChild(hoveredElement);
	}
	if (!child) return;
	setHoveredElement(child);
}

function moveHoverSibling(direction: 'prev' | 'next'): void {
	const base = hoveredElement || (selectedElements.length > 0 ? selectedElements[selectedElements.length - 1] : null);
	if (!base) return;
	const sibling = findAdjacentPickableSibling(base, direction);
	if (!sibling) return;
	descendStack = [];
	if (hoveredElement) {
		setHoveredElement(sibling);
	} else {
		const next = selectedElements.filter(el => el !== base);
		next.push(sibling);
		commitSelection(next);
	}
}

function undoSelection(): void {
	const previous = undoStack.pop();
	if (!previous) return;
	descendStack = [];
	selectedElements = dedupeAndSortElements(previous);
	renderSelectedOverlays();
	renderMenu();
	callbacks.onSelectionChange?.(selectedElements.length);
}

async function confirmAndClip(): Promise<void> {
	if (selectedElements.length === 0 && hoveredElement && !hoveredCrossOrigin) {
		toggleSelectElement(hoveredElement);
	}
	if (selectedElements.length === 0) return;
	await callbacks.onClip?.();
}

async function confirmAndRead(): Promise<void> {
	if (selectedElements.length === 0 && hoveredElement && !hoveredCrossOrigin) {
		toggleSelectElement(hoveredElement);
	}
	if (selectedElements.length === 0) return;
	await callbacks.onRead?.();
}

function cancelAndExit(): void {
	const snapshotChanged =
		sessionSnapshot.length !== selectedElements.length ||
		sessionSnapshot.some((el, i) => el !== selectedElements[i]);
	selectedElements = dedupeAndSortElements(sessionSnapshot);
	exitRegionPicker({ keepSelection: true, notify: true });
	if (snapshotChanged) {
		callbacks.onSelectionChange?.(selectedElements.length);
	}
}

function handleMouseMove(e: MouseEvent): void {
	if (!active) return;
	if (isClipperInteractiveTarget(e.target)) {
		setHoveredElement(null);
		return;
	}

	pendingPointerX = e.clientX;
	pendingPointerY = e.clientY;
	if (hoverRafId !== null) return;

	let completed = false;
	const id = requestAnimationFrame(() => {
		completed = true;
		hoverRafId = null;
		if (!active) return;
		const hit = findPickableElementAtPoint(pendingPointerX, pendingPointerY);
		if (hit !== hoveredElement) {
			descendStack = [];
			setHoveredElement(hit);
		}
	});
	if (!completed) {
		hoverRafId = id;
	}
}

function blockInteractiveEvent(e: Event): boolean {
	if (!active) return false;
	if (isClipperInteractiveTarget(e.target)) return false;
	e.preventDefault();
	e.stopImmediatePropagation();
	return true;
}

function handleClick(e: MouseEvent): void {
	if (!blockInteractiveEvent(e)) return;

	let target = hoveredElement;
	if (!target && (e.clientX !== 0 || e.clientY !== 0)) {
		target = findPickableElementAtPoint(e.clientX, e.clientY);
	}
	if (!target && e.target instanceof Element) {
		target = filterPickableElement(e.target);
	}
	if (target) {
		toggleSelectElement(target);
	}
}

function handleKeyDown(e: KeyboardEvent): void {
	if (!active) return;

	if (e.key === 'Escape') {
		e.preventDefault();
		e.stopImmediatePropagation();
		cancelAndExit();
		return;
	}

	if (
		isClipperInteractiveTarget(e.target) ||
		(e.target instanceof Element && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName))
	) {
		return;
	}

	if (e.key === 'Enter') {
		e.preventDefault();
		e.stopImmediatePropagation();
		void confirmAndClip();
		return;
	}

	if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'r' || e.key === 'R')) {
		e.preventDefault();
		e.stopImmediatePropagation();
		void confirmAndRead();
		return;
	}

	if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
		e.preventDefault();
		e.stopImmediatePropagation();
		expandHover();
		return;
	}

	if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
		e.preventDefault();
		e.stopImmediatePropagation();
		narrowHover();
		return;
	}

	if (e.key === 'ArrowLeft') {
		e.preventDefault();
		e.stopImmediatePropagation();
		moveHoverSibling('prev');
		return;
	}

	if (e.key === 'ArrowRight') {
		e.preventDefault();
		e.stopImmediatePropagation();
		moveHoverSibling('next');
		return;
	}

	if (e.key === 'Backspace' || e.key === 'Delete') {
		if (selectedElements.length > 0) {
			e.preventDefault();
			e.stopImmediatePropagation();
			commitSelection(selectedElements.slice(0, -1));
		}
		return;
	}

	if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
		e.preventDefault();
		e.stopImmediatePropagation();
		undoSelection();
	}
}

function handleScrollOrResize(): void {
	scheduleOverlaySync();
}

function attachListeners(): void {
	if (listenersAttached) return;
	window.addEventListener('mousemove', handleMouseMove, { capture: true });
	window.addEventListener('click', handleClick, { capture: true });
	window.addEventListener('mousedown', blockInteractiveEvent, { capture: true });
	window.addEventListener('mouseup', blockInteractiveEvent, { capture: true });
	window.addEventListener('pointerdown', blockInteractiveEvent, { capture: true });
	window.addEventListener('submit', blockInteractiveEvent, { capture: true });
	window.addEventListener('keydown', handleKeyDown, { capture: true });
	window.addEventListener('scroll', handleScrollOrResize, { capture: true, passive: true });
	window.addEventListener('resize', handleScrollOrResize, { passive: true });
	listenersAttached = true;
}

function detachListeners(): void {
	if (!listenersAttached) return;
	window.removeEventListener('mousemove', handleMouseMove, { capture: true });
	window.removeEventListener('click', handleClick, { capture: true });
	window.removeEventListener('mousedown', blockInteractiveEvent, { capture: true });
	window.removeEventListener('mouseup', blockInteractiveEvent, { capture: true });
	window.removeEventListener('pointerdown', blockInteractiveEvent, { capture: true });
	window.removeEventListener('submit', blockInteractiveEvent, { capture: true });
	window.removeEventListener('keydown', handleKeyDown, { capture: true });
	window.removeEventListener('scroll', handleScrollOrResize, { capture: true });
	window.removeEventListener('resize', handleScrollOrResize);
	listenersAttached = false;
}

export function setRegionPickerCallbacks(nextCallbacks: RegionPickerCallbacks): void {
	callbacks = { ...callbacks, ...nextCallbacks };
}

export function isRegionPickerActive(): boolean {
	return active;
}

export function getPickedRegions(): Element[] {
	pruneDisconnectedSelections();
	return [...selectedElements];
}

export function getPickedRegionCount(): number {
	pruneDisconnectedSelections();
	return selectedElements.length;
}

export function clearPickedRegions(notify: boolean = true): void {
	const hadItems = selectedElements.length > 0;
	if (hadItems) {
		undoStack.push([...selectedElements]);
	}
	selectedElements = [];
	descendStack = [];
	renderSelectedOverlays();
	renderMenu();
	if (notify && hadItems) {
		callbacks.onSelectionChange?.(0);
	}
}

export function enterRegionPicker(options: EnterRegionPickerOptions = {}): void {
	const { initialTarget, ...cbOptions } = options;
	if (Object.keys(cbOptions).length > 0) {
		setRegionPickerCallbacks(cbOptions);
	}

	pruneDisconnectedSelections();
	sessionSnapshot = [...selectedElements];
	undoStack = [];
	descendStack = [];
	active = true;

	document.body.classList.add('obsidian-region-picker-active');
	void addBrowserClassToHtml();
	attachListeners();

	const seeded = filterPickableElement(initialTarget ?? null);
	setHoveredElement(seeded);
	renderSelectedOverlays();
	renderMenu();
}

export function exitRegionPicker(options: ExitRegionPickerOptions = {}): void {
	const { keepSelection = true, notify = true } = options;
	const wasActive = active;
	active = false;

	if (hoverRafId !== null) {
		cancelAnimationFrame(hoverRafId);
		hoverRafId = null;
	}
	if (syncRafId !== null) {
		cancelAnimationFrame(syncRafId);
		syncRafId = null;
	}

	document.body.classList.remove('obsidian-region-picker-active');
	detachListeners();
	setHoveredElement(null);
	clearSelectedOverlays();
	removeMenu();

	if (!keepSelection) {
		const hadItems = selectedElements.length > 0;
		selectedElements = [];
		undoStack = [];
		descendStack = [];
		if (notify && hadItems) {
			callbacks.onSelectionChange?.(0);
		}
	}

	if (wasActive && notify) {
		callbacks.onExit?.();
	}
}
