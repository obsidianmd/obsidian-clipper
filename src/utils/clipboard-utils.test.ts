// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import browser from './browser-polyfill';
import { copyNoteToClipboard } from './clipboard-utils';

vi.mock('./browser-polyfill', () => ({
	default: {
		runtime: { getPlatformInfo: vi.fn(), sendMessage: vi.fn() },
	},
}));

const note = '---\ntitle: "Test"\n---\nLine 1\n\nLine 2\n';
const writeText = vi.fn();
const setData = vi.fn();

function mockPlatform(os: 'win' | 'mac' | 'linux' | 'android') {
	vi.mocked(browser.runtime.getPlatformInfo).mockResolvedValue({ os, arch: 'x86-64' });
}

function mockExecCommand(dispatchesCopy: boolean) {
	const execCommand = vi.fn(() => {
		if (!dispatchesCopy) return false;
		const event = new Event('copy', { bubbles: true, cancelable: true });
		Object.assign(event, { clipboardData: { setData } });
		return !document.dispatchEvent(event);
	});
	Object.assign(document, { execCommand });
	return execCommand;
}

beforeEach(() => {
	vi.resetAllMocks();
	writeText.mockResolvedValue(undefined);
	vi.stubGlobal('navigator', { clipboard: { writeText } });
});

afterEach(() => vi.unstubAllGlobals());

describe('copyNoteToClipboard', () => {
	test('keeps line endings on Windows', async () => {
		mockPlatform('win');
		mockExecCommand(true);
		expect(await copyNoteToClipboard(note)).toBe(true);
		expect(setData).toHaveBeenCalledWith('text/plain', note);
		expect(writeText).not.toHaveBeenCalled();
	});

	test('does not handle later copy events', async () => {
		mockPlatform('win');
		const execCommand = mockExecCommand(true);
		await copyNoteToClipboard(note);
		setData.mockClear();
		execCommand();
		expect(setData).not.toHaveBeenCalled();
	});

	test('falls back to writeText when the copy event is not available', async () => {
		mockPlatform('win');
		mockExecCommand(false);
		expect(await copyNoteToClipboard(note)).toBe(true);
		expect(writeText).toHaveBeenCalledWith(note);
	});

	test.each(['mac', 'linux', 'android'] as const)('uses writeText on other platforms (%s)', async (os) => {
		mockPlatform(os);
		const execCommand = mockExecCommand(true);
		expect(await copyNoteToClipboard(note)).toBe(true);
		expect(writeText).toHaveBeenCalledWith(note);
		expect(execCommand).not.toHaveBeenCalled();
	});
});
