import { describe, test, expect } from 'vitest';
import { createEditedFields, getPageKey, setEditedFieldsPage, keepEditedValue } from './edited-fields';

describe('keepEditedValue', () => {
	test('returns the template value for a field that was not edited', () => {
		const editedFields = createEditedFields();
		setEditedFieldsPage(editedFields, '1-https://example.com/a');
		expect(keepEditedValue(editedFields, 'note-name-field', 'Page title')).toBe('Page title');
	});

	test('keeps the typed value when the same page is filled again', () => {
		const editedFields = createEditedFields();
		setEditedFieldsPage(editedFields, '1-https://example.com/a');
		editedFields.values.set('note-name-field', 'my own name');
		setEditedFieldsPage(editedFields, '1-https://example.com/a');
		expect(keepEditedValue(editedFields, 'note-name-field', 'Page title')).toBe('my own name');
	});

	test('keeps a value typed before the first fill', () => {
		const editedFields = createEditedFields();
		editedFields.values.set('note-name-field', 'my own name');
		setEditedFieldsPage(editedFields, '1-https://example.com/a');
		expect(keepEditedValue(editedFields, 'note-name-field', 'Page title')).toBe('my own name');
	});

	test('keeps an emptied field empty', () => {
		const editedFields = createEditedFields();
		editedFields.values.set('note-name-field', '');
		expect(keepEditedValue(editedFields, 'note-name-field', 'Page title')).toBe('');
	});

	test('keeps a changed checkbox', () => {
		const editedFields = createEditedFields();
		editedFields.values.set('read', false);
		expect(keepEditedValue(editedFields, 'read', true)).toBe(false);
	});

	test('drops the typed value on another page', () => {
		const editedFields = createEditedFields();
		setEditedFieldsPage(editedFields, '1-https://example.com/a');
		editedFields.values.set('note-name-field', 'my own name');
		setEditedFieldsPage(editedFields, '1-https://example.com/b');
		expect(keepEditedValue(editedFields, 'note-name-field', 'Other title')).toBe('Other title');
	});

	test('drops the typed value in another tab', () => {
		const editedFields = createEditedFields();
		setEditedFieldsPage(editedFields, '1-https://example.com/a');
		editedFields.values.set('note-name-field', 'my own name');
		setEditedFieldsPage(editedFields, '2-https://example.com/a');
		expect(keepEditedValue(editedFields, 'note-name-field', 'Page title')).toBe('Page title');
	});
});

describe('getPageKey', () => {
	const page = getPageKey(1, 'https://example.com/a?id=1');

	test.each([
		'https://example.com/a?id=1&screen_view_count=2',
		'https://example.com/a?utm_source=share&id=1',
		'https://example.com/a?id=1#section',
	])('is the same for %s', url => {
		expect(getPageKey(1, url)).toBe(page);
	});

	test.each([
		'https://example.com/b?id=1',
		'https://example.com/a?id=2',
		'https://example.com/a?id=1&t=5',
		'https://example.com/a?id=1#/inbox',
		'https://example.com/a?id=1#!inbox',
	])('is different for %s', url => {
		expect(getPageKey(1, url)).not.toBe(page);
	});

	test('is different in another tab', () => {
		expect(getPageKey(2, 'https://example.com/a?id=1')).not.toBe(page);
	});

	test('accepts an empty URL', () => {
		expect(getPageKey(1, '')).toBe('1-');
	});
});
