// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import browser from './browser-polyfill';
import { Reader } from './reader';

const SUBSTACK_PNG_URL = 'https://substackcdn.com/image/fetch/$s_!TUs5!,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Ff5398a0b-9e22-4227-abb9-ca7363507073_2000x1726.png';

function setupArticleDom(articleHtml: string): {
	article: HTMLElement;
	sendMessageSpy: ReturnType<typeof vi.spyOn>;
} {
	document.body.replaceChildren();
	const parsed = new DOMParser().parseFromString(
		`<div class="obsidian-reader-content"><article>${articleHtml}</article></div>`,
		'text/html'
	);
	const wrapper = document.adoptNode(parsed.body.firstElementChild as HTMLElement);
	document.body.appendChild(wrapper);

	const readerAny = Reader as any;
	readerAny.settings = { ...(readerAny.settings || {}), followLinks: true };
	Reader.isReaderPage = false;
	Reader.onNavigate = null;

	const sendMessageSpy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue({ success: true } as any);

	readerAny.initializeLightbox(document);
	readerAny.initializeFollowLinks(document);

	return {
		article: document.querySelector('article') as HTMLElement,
		sendMessageSpy,
	};
}

describe('Reader lightbox & followLinks interaction', () => {
	afterEach(() => {
		const readerAny = Reader as any;
		if (readerAny.lightboxKeyHandler) {
			document.removeEventListener('keydown', readerAny.lightboxKeyHandler);
			readerAny.lightboxKeyHandler = null;
		}
		readerAny.lightbox = null;
		readerAny.images = [];
		readerAny.currentImageIndex = -1;
		document.body.style.overflow = '';
		document.body.replaceChildren();
		vi.restoreAllMocks();
	});

	it('opens lightbox and prevents openReaderPage when clicking an image inside a Substack <figure><a><picture><img>', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<figure>
				<a href="${SUBSTACK_PNG_URL}">
					<picture><img src="${SUBSTACK_PNG_URL}" alt="Chart"></picture>
				</a>
				<figcaption>Substack chart</figcaption>
			</figure>
		`);

		const link = article.querySelector('a') as HTMLAnchorElement;
		const img = article.querySelector('img') as HTMLImageElement;
		expect(link.classList.contains('is-lightbox-trigger')).toBe(true);

		const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		img.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		const lightbox = document.querySelector('.obsidian-reader-lightbox');
		expect(lightbox?.classList.contains('active')).toBe(true);
		expect(sendMessageSpy).not.toHaveBeenCalled();
	});

	it('wraps <picture> outside the element inside <figure> without <a> and opens lightbox with caption on img click', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<figure>
				<picture><img src="https://example.com/photo.jpg" alt="Photo"></picture>
				<figcaption>Photo caption</figcaption>
			</figure>
		`);

		const picture = article.querySelector('picture') as HTMLElement;
		const img = article.querySelector('img') as HTMLImageElement;
		expect(picture.parentElement?.classList.contains('image-wrapper')).toBe(true);
		expect(img.parentElement).toBe(picture);

		const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		img.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		const lightbox = document.querySelector('.obsidian-reader-lightbox');
		expect(lightbox?.classList.contains('active')).toBe(true);
		expect(lightbox?.querySelector('.lightbox-caption')?.textContent).toContain('Photo caption');
		expect(sendMessageSpy).not.toHaveBeenCalled();
	});

	it('opens lightbox and prevents openReaderPage when clicking non-figure linked image', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<p><a href="https://cdn.example.com/pic.png?w=1600"><img src="https://cdn.example.com/pic.png?w=400" alt="Thumb"></a></p>
		`);

		const img = article.querySelector('img') as HTMLImageElement;
		const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		img.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		expect(document.querySelector('.obsidian-reader-lightbox')?.classList.contains('active')).toBe(true);
		expect(sendMessageSpy).not.toHaveBeenCalled();
	});

	it('opens lightbox when clicking an extensionless same-URL linked image', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<p><a href="https://images.example.com/asset/123"><img src="https://images.example.com/asset/123" alt="Asset"></a></p>
		`);

		const img = article.querySelector('img') as HTMLImageElement;
		const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		img.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		expect(document.querySelector('.obsidian-reader-lightbox')?.classList.contains('active')).toBe(true);
		expect(sendMessageSpy).not.toHaveBeenCalled();
	});

	it('navigates when clicking a <figure> image linking to an article, while expand button opens lightbox', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<figure>
				<a href="https://example.com/other-article">
					<img src="https://example.com/thumb.jpg" alt="Thumbnail">
				</a>
			</figure>
		`);

		const img = article.querySelector('img') as HTMLImageElement;
		const linkClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		img.dispatchEvent(linkClick);

		expect(document.querySelector('.obsidian-reader-lightbox')?.classList.contains('active')).toBe(false);
		expect(sendMessageSpy).toHaveBeenCalledWith({
			action: 'openReaderPage',
			url: 'https://example.com/other-article',
		});

		sendMessageSpy.mockClear();
		const expandBtn = article.querySelector('.image-expand-button') as HTMLButtonElement;
		const expandClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		expandBtn.dispatchEvent(expandClick);

		expect(document.querySelector('.obsidian-reader-lightbox')?.classList.contains('active')).toBe(true);
		expect(sendMessageSpy).not.toHaveBeenCalled();
	});

	it('preserves Cmd+Click modifier behavior on image links without opening lightbox or reader navigation', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<figure>
				<a href="${SUBSTACK_PNG_URL}">
					<img src="${SUBSTACK_PNG_URL}" alt="Chart">
				</a>
			</figure>
		`);

		const img = article.querySelector('img') as HTMLImageElement;
		const cmdClick = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true, button: 0 });
		img.dispatchEvent(cmdClick);

		expect(cmdClick.defaultPrevented).toBe(false);
		expect(document.querySelector('.obsidian-reader-lightbox')?.classList.contains('active')).toBe(false);
		expect(sendMessageSpy).not.toHaveBeenCalled();
	});

	it('does not intercept plain text links to images, PDFs, mailto, or download links in followLinks', () => {
		const { article, sendMessageSpy } = setupArticleDom(`
			<p>
				<a id="img-link" href="${SUBSTACK_PNG_URL}">Open image</a>
				<a id="pdf-link" href="https://example.com/file.pdf">Read PDF</a>
				<a id="mail-link" href="mailto:hello@example.com">Email</a>
				<a id="dl-link" download href="https://example.com/export">Download</a>
			</p>
		`);

		for (const id of ['img-link', 'pdf-link', 'mail-link', 'dl-link']) {
			const link = article.querySelector(`#${id}`) as HTMLAnchorElement;
			const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
			link.dispatchEvent(clickEvent);
			expect(clickEvent.defaultPrevented).toBe(false);
		}

		expect(sendMessageSpy).not.toHaveBeenCalled();
	});
});
