import Defuddle, { DefuddleResponse } from 'defuddle/full';
import browser from './browser-polyfill';
import { setElementHTML } from './dom-utils';
import {
	resolveEmbeddedFrameContent,
	type FrameFetcher,
	type FetchedFrame,
} from './embedded-frame';

interface FetchProxyResult {
	ok?: boolean;
	text?: string;
	finalUrl?: string;
}

export async function fetchEmbeddedFrame(
	url: string
): Promise<FetchedFrame | null> {
	try {
		const response = await browser.runtime.sendMessage({
			action: 'fetchProxy',
			url,
			options: {},
		}) as FetchProxyResult | undefined;
		if (!response?.ok) return null;
		return {
			html: response.text ?? '',
			finalUrl: response.finalUrl || url,
		};
	} catch {
		return null;
	}
}

// Parse document content for clipping. In reader mode, extracts from
// the article's original HTML to avoid reader UI artifacts.
export async function parseForClip(
	doc: Document,
	fetcher: FrameFetcher = fetchEmbeddedFrame
): Promise<DefuddleResponse> {
	const readerArticle = doc.querySelector(
		'.obsidian-reader-active .obsidian-reader-content article'
	);
	if (readerArticle) {
		const readerDoc = doc.implementation.createHTMLDocument();
		const originalHtml = readerArticle.getAttribute('data-original-html');
		if (originalHtml) {
			setElementHTML(readerDoc.body, originalHtml);
		} else {
			readerDoc.body.replaceChildren(
				...Array.from(readerArticle.childNodes).map(
					n => readerDoc.importNode(n, true)
				)
			);
		}
		return new Defuddle(readerDoc, { url: '' }).parse();
	}
	const wrapperResult = new Defuddle(doc, { url: doc.URL }).parse();
	const resolved = await resolveEmbeddedFrameContent(
		doc,
		wrapperResult,
		fetcher
	);
	return resolved.result;
}
