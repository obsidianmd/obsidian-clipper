import { decompressFromUTF16 } from 'lz-string';
import browser from './browser-polyfill';

export interface SettingsExportOptions {
	includeApiKeys?: boolean;
}

function stripProviderApiKeys(rawData: Record<string, any>): Record<string, any> {
	const interpreterSettings = rawData.interpreter_settings;
	if (!interpreterSettings || typeof interpreterSettings !== 'object' || !Array.isArray(interpreterSettings.providers)) {
		return rawData;
	}
	return {
		...rawData,
		interpreter_settings: {
			...interpreterSettings,
			providers: interpreterSettings.providers.map((provider: Record<string, any>) => {
				if (!provider || typeof provider !== 'object' || !('apiKey' in provider)) {
					return provider;
				}
				const { apiKey, ...rest } = provider;
				return rest;
			}),
		},
	};
}

export function prepareSettingsExportData(rawData: Record<string, any>, options: SettingsExportOptions = {}): Record<string, any> {
	let exportData: Record<string, any> = { ...rawData };

	const templateIds = Array.isArray(exportData.template_list) ? exportData.template_list : [];
	for (const id of templateIds) {
		const key = `template_${id}`;
		if (exportData[key] && Array.isArray(exportData[key])) {
			try {
				const compressedData = (exportData[key] as string[]).join('');
				const decompressedData = decompressFromUTF16(compressedData);
				exportData[key] = JSON.parse(decompressedData);
			} catch (error) {
				console.error(`Failed to decompress template ${id}:`, error);
			}
		}
	}

	if (options.includeApiKeys !== true) {
		exportData = stripProviderApiKeys(exportData);
	}

	return exportData;
}

export async function buildSettingsExportData(options: SettingsExportOptions = {}): Promise<Record<string, any>> {
	const allData = await browser.storage.sync.get(null) as Record<string, any>;
	return prepareSettingsExportData(allData, options);
}
