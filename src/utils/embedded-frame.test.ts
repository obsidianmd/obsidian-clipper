// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import browser from './browser-polyfill';
import { parseForClip } from './clip-utils';

const wrapperUrl =
	'https://huggingface.co/spaces/HuggingFaceTB/smol-training-playbook';
const frameUrl =
	'https://huggingfacetb-smol-training-playbook.hf.space/?__theme=system';

const wrapperHtml = `<!DOCTYPE html>
<html>
<head>
	<meta name="description" content="A Hugging Face Space wrapper">
	<title>The Smol Training Playbook - a Hugging Face Space</title>
</head>
<body>
	<main>
		<p>Refreshing</p>
		<iframe id="corgian-clipper-iframe"
			src="chrome-extension://mock-id/side-panel.html"></iframe>
		<iframe class="space-iframe" aria-label="docker space app"
			src="${frameUrl}"></iframe>
	</main>
</body>
</html>`;

const frameHtml = `<!DOCTYPE html>
<html>
<head>
	<meta property="og:title" content="The Smol Training Playbook">
	<meta name="description" content="The Smol Training Playbook">
	<meta property="article:published_time" content="Oct. 30, 2025">
	<meta property="article:author" content="Loubna Ben Allal">
	<title>The Smol Training Playbook</title>
</head>
<body>
	<main>
		<h2 id="introduction">Introduction</h2>
		<p>Training a high-performance language model is never as
		straightforward as the final report suggests. The published ablations
		look clean, but the real work includes debugging dataloaders at two in
		the morning, tracking unexplained loss spikes, and uncovering subtle
		bugs in tensor-parallel communication. Every architecture choice and
		dataset decision hides hours of experiments that did not make it into
		the paper. Reliable training pipelines require careful measurement,
		patient iteration, and a willingness to question assumptions before
		scaling up compute.</p>
	</main>
</body>
</html>`;

function createDocument(html: string, url: string): Document {
	const doc = new DOMParser().parseFromString(html, 'text/html');
	Object.defineProperty(doc, 'URL', { value: url, configurable: true });
	return doc;
}

describe('embedded frame clipping', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('uses article content from a content iframe on a thin wrapper page',
	async () => {
		const sendMessage = vi.spyOn(browser.runtime, 'sendMessage')
			.mockResolvedValueOnce({
				ok: true,
				text: frameHtml,
				finalUrl: frameUrl,
			});
		const wrapperDocument = createDocument(wrapperHtml, wrapperUrl);

		const result = await parseForClip(wrapperDocument);

		expect(sendMessage).toHaveBeenCalledTimes(1);
		expect(sendMessage).toHaveBeenCalledWith({
			action: 'fetchProxy',
			url: frameUrl,
			options: {},
		});
		expect(result.title).toBe('The Smol Training Playbook');
		expect(result.author).toBe('Loubna Ben Allal');
		expect(result.published).toBe('Oct. 30, 2025');
		expect(result.site).toBe('huggingface.co');
		expect(result.description).toBe('A Hugging Face Space wrapper');
		expect(result.wordCount).toBeGreaterThan(50);
		expect(result.content).toContain('Introduction');
		expect(result.content).toContain(
			'Training a high-performance language model'
		);
		expect(result.content).not.toContain('Refreshing');
	});

	test('keeps wrapper content when the wrapper already has article text',
	async () => {
		const fetcher = vi.fn(async (url: string) => ({
			html: frameHtml,
			finalUrl: url,
		}));
		const substantiveWrapper = `<!DOCTYPE html>
<html>
<head><title>Wrapper article</title></head>
<body>
	<main>
		<h1>Wrapper article heading</h1>
		<p>This wrapper page already contains the full article body with
		enough words for direct extraction. It should keep this text instead
		of replacing it with something loaded from an embedded frame.</p>
		<iframe src="${frameUrl}"></iframe>
	</main>
</body>
</html>`;
		const wrapperDocument =
			createDocument(substantiveWrapper, wrapperUrl);

		const result = await parseForClip(wrapperDocument, fetcher);

		expect(fetcher).not.toHaveBeenCalled();
		expect(result.title).toBe('Wrapper article');
		expect(result.content).toContain('already contains the full article body');
	});
});
