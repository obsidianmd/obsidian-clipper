// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	enterRegionPicker,
	exitRegionPicker,
	isRegionPickerActive,
	getPickedRegions,
	getPickedRegionCount,
	clearPickedRegions,
} from './region-picker';

describe('region-picker', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
		vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
			cb(0);
			return 1;
		});
		vi.stubGlobal('cancelAnimationFrame', () => {});
	});

	afterEach(() => {
		exitRegionPicker({ keepSelection: false, notify: false });
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test('enters and exits cleanly, toggling body class, menu, and overlays', () => {
		document.body.innerHTML = '<main><article id="a1"><p>Hello</p></article></main>';
		const a1 = document.getElementById('a1')!;

		const onExit = vi.fn();
		enterRegionPicker({ initialTarget: a1, onExit });

		expect(isRegionPickerActive()).toBe(true);
		expect(document.body.classList.contains('obsidian-region-picker-active')).toBe(true);
		expect(document.querySelector('.obsidian-region-picker-menu')).not.toBeNull();
		expect(document.querySelector('.obsidian-region-hover-overlay')).not.toBeNull();

		exitRegionPicker({ keepSelection: true, notify: true });
		expect(isRegionPickerActive()).toBe(false);
		expect(document.body.classList.contains('obsidian-region-picker-active')).toBe(false);
		expect(document.querySelector('.obsidian-region-picker-menu')).toBeNull();
		expect(document.querySelector('.obsidian-region-hover-overlay')).toBeNull();
		expect(onExit).toHaveBeenCalledTimes(1);
	});

	test('intercepts link clicks on host page while allowing picker menu button clicks', () => {
		document.body.innerHTML = '<main><a id="nav-link" href="/next">Next</a></main>';
		const link = document.getElementById('nav-link')!;
		const pageClickSpy = vi.fn();
		link.addEventListener('click', pageClickSpy);

		enterRegionPicker({ initialTarget: link });

		const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
		link.dispatchEvent(clickEvent);

		expect(clickEvent.defaultPrevented).toBe(true);
		expect(pageClickSpy).not.toHaveBeenCalled();
		expect(getPickedRegions()).toEqual([link]);

		// Clicking Clear button on floating menu works.
		const clearBtn = document.getElementById('obsidian-region-clear')!;
		expect(clearBtn).not.toBeNull();
		clearBtn.click();
		expect(getPickedRegionCount()).toBe(0);
	});

	test('handles multi-region selection, ancestor replacement, and Cmd/Ctrl+Z undo', () => {
		document.body.innerHTML = `
			<section id="s1"><p id="p1">One</p><p id="p2">Two</p></section>
			<section id="s2"><p id="p3">Three</p></section>
		`;
		const s1 = document.getElementById('s1')!;
		const p1 = document.getElementById('p1')!;
		const p3 = document.getElementById('p3')!;

		const onSelectionChange = vi.fn();
		enterRegionPicker({ initialTarget: p1, onSelectionChange });

		p1.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(getPickedRegions()).toEqual([p1]);

		// Select second independent element.
		document.elementFromPoint = vi.fn().mockReturnValue(p3);
		window.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
		p3.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
		expect(getPickedRegions()).toEqual([p1, p3]);
		expect(document.querySelectorAll('.obsidian-region-selected-overlay').length).toBe(2);

		// Selecting ancestor s1 subsumes p1 and keeps p3.
		document.elementFromPoint = vi.fn().mockReturnValue(s1);
		window.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }));
		s1.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
		expect(getPickedRegions()).toEqual([s1, p3]);

		// Undo restores [p1, p3].
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true }));
		expect(getPickedRegions()).toEqual([p1, p3]);
		expect(onSelectionChange).toHaveBeenCalled();
	});

	test('supports ArrowUp, ArrowDown, ArrowLeft, ArrowRight traversal and Enter confirm', async () => {
		document.body.innerHTML = `
			<main id="main">
				<article id="art1"><p id="p1">First</p></article>
				<article id="art2"><p id="p2">Second</p></article>
			</main>
		`;
		const p1 = document.getElementById('p1')!;
		const art1 = document.getElementById('art1')!;
		const art2 = document.getElementById('art2')!;

		const onClip = vi.fn();
		enterRegionPicker({ initialTarget: p1, onClip });

		// ArrowUp expands p1 -> art1
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
		expect(document.querySelector('.obsidian-region-hover-overlay .obsidian-region-label')?.textContent).toContain('article#art1');

		// ArrowRight moves art1 -> art2
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
		expect(document.querySelector('.obsidian-region-hover-overlay .obsidian-region-label')?.textContent).toContain('article#art2');

		// ArrowLeft moves back art2 -> art1, ArrowDown pops descendStack -> p1
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
		expect(document.querySelector('.obsidian-region-hover-overlay .obsidian-region-label')?.textContent).toContain('p#p1');

		// Enter with 0 pre-selected auto-selects hovered p1 and triggers onClip.
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
		expect(getPickedRegions()).toEqual([art1.querySelector('#p1')]);
		expect(onClip).toHaveBeenCalledTimes(1);
	});

	test('Escape cancels session and restores pre-session selection snapshot', () => {
		document.body.innerHTML = '<div id="d1">A</div><div id="d2">B</div>';
		const d1 = document.getElementById('d1')!;
		const d2 = document.getElementById('d2')!;

		// First session confirms d1
		enterRegionPicker({ initialTarget: d1 });
		d1.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		exitRegionPicker({ keepSelection: true, notify: false });
		expect(getPickedRegions()).toEqual([d1]);

		// Second session toggles d2 then hits Escape -> restores [d1]
		enterRegionPicker({ initialTarget: d2 });
		d2.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(getPickedRegions()).toEqual([d1, d2]);

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		expect(isRegionPickerActive()).toBe(false);
		expect(getPickedRegions()).toEqual([d1]);

		clearPickedRegions(false);
		expect(getPickedRegionCount()).toBe(0);
	});

	test('ignores Clipper UI elements such as embedded container', () => {
		document.body.innerHTML = `
			<div id="obsidian-clipper-container"><button id="inside-clipper">Clip</button></div>
			<p id="real">Content</p>
		`;
		const inside = document.getElementById('inside-clipper')!;
		document.elementFromPoint = vi.fn().mockReturnValue(inside);

		enterRegionPicker({ initialTarget: inside });
		expect(document.querySelector('.obsidian-region-hover-overlay')).toBeNull();

		const clickEv = new MouseEvent('click', { bubbles: true, cancelable: true });
		inside.dispatchEvent(clickEv);
		expect(clickEv.defaultPrevented).toBe(false);
		expect(getPickedRegionCount()).toBe(0);
	});

	test('renders Read button alongside Clip button and invokes onRead when clicked', () => {
		document.body.innerHTML = '<article id="art"><p>Readable content</p></article>';
		const art = document.getElementById('art')!;
		const onRead = vi.fn();

		enterRegionPicker({ initialTarget: art, onRead });
		art.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

		const clipBtn = document.getElementById('obsidian-region-clip');
		const readBtn = document.getElementById('obsidian-region-read');
		expect(clipBtn).not.toBeNull();
		expect(readBtn).not.toBeNull();
		expect(clipBtn?.nextElementSibling).toBe(readBtn);

		readBtn!.click();
		expect(onRead).toHaveBeenCalledTimes(1);
	});

	test('pressing R without modifiers reads hovered region, while Ctrl+R and Meta+R are ignored', () => {
		document.body.innerHTML = '<section id="sec"><p>Block</p></section>';
		const sec = document.getElementById('sec')!;
		const onRead = vi.fn();

		enterRegionPicker({ initialTarget: sec, onRead });

		const ctrlR = new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, cancelable: true });
		window.dispatchEvent(ctrlR);
		expect(ctrlR.defaultPrevented).toBe(false);
		expect(onRead).not.toHaveBeenCalled();

		const metaR = new KeyboardEvent('keydown', { key: 'R', metaKey: true, cancelable: true });
		window.dispatchEvent(metaR);
		expect(metaR.defaultPrevented).toBe(false);
		expect(onRead).not.toHaveBeenCalled();

		const plainR = new KeyboardEvent('keydown', { key: 'r', cancelable: true });
		window.dispatchEvent(plainR);
		expect(plainR.defaultPrevented).toBe(true);
		expect(getPickedRegions()).toEqual([sec]);
		expect(onRead).toHaveBeenCalledTimes(1);
	});
});
