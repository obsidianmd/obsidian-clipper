// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { initializeDragAndDrop } from './drag-and-drop';
import { createDefaultTemplate, setEditingTemplateIndex, templates } from '../managers/template-manager';

it('reorders template properties only when a touch on a handle completes', () => {
	document.body.innerHTML = '<ul id="template-list"></ul><div id="template-properties"></div>';
	const list = document.getElementById('template-properties')!;
	list.setPointerCapture = vi.fn();
	list.getBoundingClientRect = () => new DOMRect(0, 0, 300, 80);
	const template = createDefaultTemplate();
	template.properties = ['a', 'b'].map(id => ({ id, name: id, value: '' }));
	templates.push(template);
	setEditingTemplateIndex(templates.length - 1);
	try {
		initializeDragAndDrop();
		for (const [index, property] of template.properties.entries()) {
			const row = document.createElement('div');
			row.className = 'property-editor';
			row.dataset.id = property.id;
			row.innerHTML = '<div class="drag-handle"><svg></svg></div><input>';
			row.getBoundingClientRect = () => new DOMRect(0, index * 40, 300, 40);
			list.appendChild(row);
		}
		const send = (target: Element, type: string, clientY: number) =>
			target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 10, clientY }));
		const handle = list.querySelector('svg')!;
		send(list.querySelector('input')!, 'pointerdown', 20);
		expect(list.setPointerCapture).not.toHaveBeenCalled();
		send(handle, 'pointerdown', 20);
		send(list, 'pointermove', 75);
		expect(list.querySelector('.dragging')).not.toBeNull();
		send(list, 'pointercancel', 75);
		expect(list.querySelector('.dragging')).toBeNull();
		expect(list.firstElementChild?.contains(handle)).toBe(true);
		expect(template.properties[0].id).toBe('a');

		send(handle, 'pointerdown', 20);
		send(list, 'pointermove', 75);
		send(list, 'pointerup', 75);
		expect(list.lastElementChild?.contains(handle)).toBe(true);
		expect(template.properties.map(p => p.id)).toEqual(['b', 'a']);
	} finally {
		setEditingTemplateIndex(-1);
		templates.pop();
		document.body.replaceChildren();
	}
});
