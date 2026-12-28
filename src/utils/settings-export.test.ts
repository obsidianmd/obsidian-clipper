import { describe, expect, it } from 'vitest';
import { compressToUTF16 } from 'lz-string';
import { prepareSettingsExportData } from './settings-export';

function compressedChunks(value: unknown): string[] {
	const compressed = compressToUTF16(JSON.stringify(value));
	const chunks: string[] = [];
	for (let i = 0; i < compressed.length; i += 8000) {
		chunks.push(compressed.slice(i, i + 8000));
	}
	return chunks;
}

describe('prepareSettingsExportData', () => {
	it('restores compressed templates', () => {
		const template = { id: 't1', name: 'Demo', behavior: 'create' };
		const result = prepareSettingsExportData({
			template_list: ['t1'],
			template_t1: compressedChunks(template),
		});
		expect(result.template_t1).toEqual(template);
	});

	it('strips provider apiKey by default without mutating the input', () => {
		const raw = {
			interpreter_settings: {
				providers: [
					{ id: 'p1', name: 'One', apiKey: 'sk-secret', baseUrl: 'https://api.example.com' },
					{ id: 'p2', name: 'Two' },
				],
			},
		};
		const result = prepareSettingsExportData(raw);
		expect(result.interpreter_settings.providers[0]).toEqual({
			id: 'p1', name: 'One', baseUrl: 'https://api.example.com',
		});
		expect(result.interpreter_settings.providers[1]).toEqual({ id: 'p2', name: 'Two' });
		expect(raw.interpreter_settings.providers[0].apiKey).toBe('sk-secret');
	});

	it('keeps provider apiKey when includeApiKeys is true', () => {
		const raw = {
			interpreter_settings: {
				providers: [{ id: 'p1', name: 'One', apiKey: 'sk-secret' }],
			},
		};
		const result = prepareSettingsExportData(raw, { includeApiKeys: true });
		expect(result.interpreter_settings.providers[0].apiKey).toBe('sk-secret');
	});

	it('does not throw when a template cannot be decompressed or settings are missing', () => {
		expect(() => prepareSettingsExportData({
			template_list: ['broken'],
			template_broken: ['not-a-lz-string'],
		})).not.toThrow();
		expect(() => prepareSettingsExportData({})).not.toThrow();
	});
});
