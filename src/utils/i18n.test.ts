import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import browser from './browser-polyfill';
import { getAvailableLanguages, matchBrowserLanguage, setDayjsLocale } from './i18n';

describe('matchBrowserLanguage', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('matches regional language codes before base language', () => {
		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('pt-BR');
		expect(matchBrowserLanguage()).toBe('pt_BR');

		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('pt_BR');
		expect(matchBrowserLanguage()).toBe('pt_BR');

		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('zh-CN');
		expect(matchBrowserLanguage()).toBe('zh_CN');

		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('zh-TW');
		expect(matchBrowserLanguage()).toBe('zh_TW');
	});

	it('falls back to base language when regional variant is unavailable', () => {
		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('pt-PT');
		expect(matchBrowserLanguage()).toBe('pt');

		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('es-MX');
		expect(matchBrowserLanguage()).toBe('es');

		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('en-GB');
		expect(matchBrowserLanguage()).toBe('en');
	});

	it('defaults to English for unsupported languages', () => {
		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('xx-YY');
		expect(matchBrowserLanguage()).toBe('en');
	});
});

describe('setDayjsLocale', () => {
	afterEach(() => {
		dayjs.locale('en');
	});

	it('loads a valid dayjs locale for every available language', () => {
		const languages = getAvailableLanguages().filter(lang => lang.code !== '');
		for (const { code } of languages) {
			dayjs.locale('en');
			setDayjsLocale(code);
			if (code !== 'en') {
				expect(dayjs.locale(), `Expected dayjs locale to change for ${code}`).not.toBe('en');
			}
		}
	});

	it('sets Brazilian Portuguese and Chinese regional locales', () => {
		setDayjsLocale('pt_BR');
		expect(dayjs.locale()).toBe('pt-br');

		setDayjsLocale('zh_CN');
		expect(dayjs.locale()).toBe('zh-cn');

		setDayjsLocale('zh_TW');
		expect(dayjs.locale()).toBe('zh-tw');
	});
});
