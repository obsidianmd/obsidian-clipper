// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { matchTemplate } from '../api';
import type { Template } from '../types/types';
import { compileTemplate } from './template-compiler';

const template: Template = JSON.parse(readFileSync(resolve('examples/feishu-clip/template.json'), 'utf8'));
const scopeProperty = template.properties.find(property => property.name === 'feishu-clip')!;
const syntheticUrl = 'https://example.feishu.cn/docx/FictionalDocument';

describe('Feishu companion template', () => {
	test.each([
		[syntheticUrl, true],
		['https://example.larksuite.com/wiki/FictionalPage?from=browser#section', true],
		['https://feishu.cn/docs/FictionalLegacy/', true],
		['https://example.feishu.cn.example.org/docx/FictionalDocument', false],
		['https://example.feishu.cn/sheets/FictionalSheet', false],
		['https://example.feishu.cn/docx/FictionalDocument/extra', false],
		['http://example.feishu.cn/docx/FictionalDocument', false],
	])('matches %s as a document: %s', (url, expected) => {
		expect(Boolean(matchTemplate([template], url))).toBe(expected);
	});

	test.each([
		['', '', '', 'full'],
		['Selected text', '', '', 'selection'],
		['', '<img alt="Selected drawing">', '', 'selection'],
		['', '', '[{"text":"Synthetic highlight"}]', 'highlights'],
		['Selected text', '', '[{"text":"Synthetic highlight"}]', 'selection'],
	])('preserves the clip scope (%s, %s, %s)', async (selection, selectionHtml, highlights, expected) => {
		const variables = { '{{selection}}': selection, '{{selectionHtml}}': selectionHtml, '{{highlights}}': highlights };
		expect(await compileTemplate(0, scopeProperty.value, variables, syntheticUrl)).toBe(expected);
	});
});
