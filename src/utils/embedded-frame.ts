import Defuddle, { DefuddleResponse } from 'defuddle/full';

export interface FetchedFrame {
	html: string;
	finalUrl: string;
}

export type FrameFetcher = (url: string) => Promise<FetchedFrame | null>;

export interface EmbeddedFrameExtraction {
	frameUrl: string;
	frameDocument: Document;
	result: DefuddleResponse;
}

export interface ResolvedPageContent {
	result: DefuddleResponse;
	frameDocument: Document | null;
	frameUrl: string | null;
}

const WRAPPER_WORD_COUNT_MAX = 20;
const FRAME_WORD_COUNT_MIN = 50;
const FRAME_WORD_COUNT_MULTIPLIER = 3;
const MAX_FRAME_CANDIDATES = 3;
const NON_CONTENT_ANCESTORS = 'nav, aside, footer, header';
const MAIN_CONTENT_ANCESTORS = 'main, article, [role="main"]';

interface FrameCandidate {
	frame: HTMLIFrameElement;
	url: string;
}

function resolveFrameUrl(
	frame: HTMLIFrameElement,
	doc: Document
): string | null {
	const raw = frame.getAttribute('src');
	if (!raw) return null;
	const base = doc.URL && doc.URL !== 'about:blank' ? doc.URL : doc.baseURI;
	try {
		const url = new URL(raw, base);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') {
			return null;
		}
		return url.href;
	} catch {
		return null;
	}
}

function isHiddenFrame(frame: HTMLIFrameElement): boolean {
	if (frame.hidden) return true;
	if (frame.getAttribute('aria-hidden') === 'true') return true;
	const style = frame.getAttribute('style') || '';
	return /display\s*:\s*none/i.test(style);
}

function isExtensionFrame(frame: HTMLIFrameElement, url: string): boolean {
	if (frame.id === 'corgian-clipper-iframe') return true;
	return /^(chrome|moz|safari-web)-extension:/i.test(url);
}

function framePriority(frame: HTMLIFrameElement): number {
	if (frame.closest(NON_CONTENT_ANCESTORS)) return 0;
	return frame.closest(MAIN_CONTENT_ANCESTORS) ? 2 : 1;
}

function getContentFrameUrls(doc: Document): string[] {
	const candidates: FrameCandidate[] = [];
	for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
		if (isHiddenFrame(frame)) continue;
		const url = resolveFrameUrl(frame, doc);
		if (!url || isExtensionFrame(frame, url)) continue;
		candidates.push({ frame, url });
	}
	candidates.sort(
		(a, b) => framePriority(b.frame) - framePriority(a.frame)
	);
	return candidates
		.slice(0, MAX_FRAME_CANDIDATES)
		.map(candidate => candidate.url);
}

export function shouldPreferFrameContent(
	wrapper: DefuddleResponse,
	frame: DefuddleResponse
): boolean {
	if (wrapper.wordCount > WRAPPER_WORD_COUNT_MAX) return false;
	const minimum = Math.max(
		FRAME_WORD_COUNT_MIN,
		wrapper.wordCount * FRAME_WORD_COUNT_MULTIPLIER
	);
	return frame.wordCount >= minimum;
}

async function fetchFrame(
	url: string,
	fetcher: FrameFetcher
): Promise<FetchedFrame | null> {
	try {
		return await fetcher(url);
	} catch {
		return null;
	}
}

function parseFrameDocument(fetched: FetchedFrame): Document {
	const parser = new DOMParser();
	const frameDocument = parser.parseFromString(fetched.html, 'text/html');
	Object.defineProperty(frameDocument, 'URL', {
		value: fetched.finalUrl,
		configurable: true,
	});
	return frameDocument;
}

export async function extractEmbeddedFrame(
	doc: Document,
	wrapperResult: DefuddleResponse,
	fetcher: FrameFetcher
): Promise<EmbeddedFrameExtraction | null> {
	if (wrapperResult.wordCount > WRAPPER_WORD_COUNT_MAX) return null;
	let best: EmbeddedFrameExtraction | null = null;
	for (const frameUrl of getContentFrameUrls(doc)) {
		const fetched = await fetchFrame(frameUrl, fetcher);
		if (!fetched) continue;
		const frameDocument = parseFrameDocument(fetched);
		const frameResult = new Defuddle(
			frameDocument,
			{ url: fetched.finalUrl }
		).parse();
		if (!shouldPreferFrameContent(wrapperResult, frameResult)) continue;
		if (!best || frameResult.wordCount > best.result.wordCount) {
			best = {
				frameUrl: fetched.finalUrl,
				frameDocument,
				result: frameResult,
			};
		}
	}
	return best;
}

export function mergeEmbeddedFrameResult(
	wrapper: DefuddleResponse,
	frame: DefuddleResponse
): DefuddleResponse {
	const frameDescriptionIsTitle =
		frame.description === frame.title || !frame.description;
	return {
		...frame,
		title: frame.title || wrapper.title,
		author: frame.author || wrapper.author,
		description: frameDescriptionIsTitle
			? wrapper.description
			: frame.description,
		published: frame.published || wrapper.published,
		site: wrapper.site || frame.site,
		favicon: wrapper.favicon || frame.favicon,
		image: wrapper.image || frame.image,
		language: frame.language || wrapper.language,
		parseTime: wrapper.parseTime + frame.parseTime,
		metaTags: frame.metaTags ?? wrapper.metaTags,
		schemaOrgData: frame.schemaOrgData ?? wrapper.schemaOrgData,
		variables: frame.variables ?? wrapper.variables,
	};
}

export async function resolveEmbeddedFrameContent(
	doc: Document,
	wrapperResult: DefuddleResponse,
	fetcher: FrameFetcher
): Promise<ResolvedPageContent> {
	const embedded = await extractEmbeddedFrame(doc, wrapperResult, fetcher);
	if (!embedded) {
		return {
			result: wrapperResult,
			frameDocument: null,
			frameUrl: null,
		};
	}
	return {
		result: mergeEmbeddedFrameResult(wrapperResult, embedded.result),
		frameDocument: embedded.frameDocument,
		frameUrl: embedded.frameUrl,
	};
}
