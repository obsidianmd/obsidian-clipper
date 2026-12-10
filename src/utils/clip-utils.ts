import Defuddle from 'defuddle/full';
import { setElementHTML } from './dom-utils';

// Parse document content for clipping. In reader mode, extracts from
// the article's original HTML to avoid reader UI artifacts.
export function parseForClip(doc: Document) {
	const readerArticle = doc.querySelector('.obsidian-reader-active .obsidian-reader-content article');
	if (readerArticle) {
		const originalHtml = readerArticle.getAttribute('data-original-html');
		if (readerArticle.getAttribute('data-region-reader') === 'true' && originalHtml) {
			const title = doc.querySelector('.obsidian-reader-content main > h1, .obsidian-reader-content h1')?.textContent?.trim() || doc.title || '';
			return {
				content: originalHtml,
				title,
			};
		}
		const readerDoc = doc.implementation.createHTMLDocument();
		if (originalHtml) {
			setElementHTML(readerDoc.body, originalHtml);
		} else {
			readerDoc.body.replaceChildren(
				...Array.from(readerArticle.childNodes).map(n => readerDoc.importNode(n, true))
			);
		}
		return new Defuddle(readerDoc, { url: '' }).parse();
	}
	return new Defuddle(doc, { url: doc.URL }).parse();
}
