import { describe, expect, it } from 'vitest';
import {
	normalizeUrl,
	isSafeHttpUrl,
	isImageUrl,
	isNonArticleUrl,
	isBinaryContentType,
} from './url-utils';

describe('normalizeUrl', () => {
	it('removes fragments and ephemeral query parameters', () => {
		expect(normalizeUrl('https://example.com/page?keep=yes&utm_source=news#section'))
			.toBe('https://example.com/page?keep=yes');
	});

	it('preserves non-ephemeral query parameters', () => {
		expect(normalizeUrl('https://example.com/page?q=clipper&lang=en'))
			.toBe('https://example.com/page?q=clipper&lang=en');
	});

	it('returns invalid URLs unchanged', () => {
		expect(normalizeUrl('not a url')).toBe('not a url');
	});
});

describe('isSafeHttpUrl', () => {
	it('accepts http and https URLs and rejects other schemes or invalid strings', () => {
		expect(isSafeHttpUrl('https://example.com/article')).toBe(true);
		expect(isSafeHttpUrl('http://example.com/article')).toBe(true);
		expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
		expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
		expect(isSafeHttpUrl('file:///etc/passwd')).toBe(false);
		expect(isSafeHttpUrl('not a url')).toBe(false);
	});
});

describe('isImageUrl', () => {
	it('detects Substack image CDN URLs including exact bug report URL', () => {
		expect(isImageUrl(
			'https://substackcdn.com/image/fetch/$s_!TUs5!,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Ff5398a0b-9e22-4227-abb9-ca7363507073_2000x1726.png'
		)).toBe(true);
		expect(isImageUrl('https://substackcdn.com/image/fetch/w_1456,c_limit,f_auto/https%3A%2F%2Fexample.com%2Fphoto%3Fid%3D42')).toBe(true);
	});

	it('detects direct image extensions with query strings or fragments', () => {
		expect(isImageUrl('https://cdn.example.com/photo.webp?w=1200#full')).toBe(true);
		expect(isImageUrl('https://cdn.example.com/pic.jpg')).toBe(true);
		expect(isImageUrl('https://cdn.example.com/hero.avif?v=2')).toBe(true);
		expect(isImageUrl('https://cdn.example.com/icon.svg')).toBe(true);
	});

	it('detects Twitter/Imgix format queries and Next.js image proxy URLs', () => {
		expect(isImageUrl('https://pbs.twimg.com/media/Abc123?format=jpg&name=large')).toBe(true);
		expect(isImageUrl('https://images.unsplash.com/photo-123?auto=format&fm=webp&w=1000')).toBe(true);
		expect(isImageUrl('https://example.com/_next/image?url=%2Fhero.png&w=1200&q=75')).toBe(true);
		expect(isImageUrl('https://example.com/cdn-cgi/image/width=800/https%3A%2F%2Forigin.example.com%2Fimg.png')).toBe(true);
	});

	it('returns false for regular HTML pages and non-http schemes', () => {
		expect(isImageUrl('https://www.a16z.news/p/the-venture-barbell-is-a-founder')).toBe(false);
		expect(isImageUrl('https://example.com/article?thumb=foo.png')).toBe(false);
		expect(isImageUrl('https://example.com/page.html?format=png')).toBe(false);
		expect(isImageUrl('mailto:a@b.com')).toBe(false);
	});
});

describe('isNonArticleUrl', () => {
	it('treats image URLs, binaries, non-http schemes, and invalid URLs as non-article', () => {
		expect(isNonArticleUrl('https://substackcdn.com/image/fetch/$s_!TUs5!/https%3A%2F%2Fexample.com%2Fa.png')).toBe(true);
		expect(isNonArticleUrl('https://example.com/report.pdf?download=1')).toBe(true);
		expect(isNonArticleUrl('https://example.com/archive.zip')).toBe(true);
		expect(isNonArticleUrl('https://example.com/clip.mp4')).toBe(true);
		expect(isNonArticleUrl('https://example.com/sheet.docx')).toBe(true);
		expect(isNonArticleUrl('mailto:editor@example.com')).toBe(true);
		expect(isNonArticleUrl('tel:+123456789')).toBe(true);
		expect(isNonArticleUrl('javascript:void(0)')).toBe(true);
		expect(isNonArticleUrl('not a url')).toBe(true);
	});

	it('returns false for regular article URLs', () => {
		expect(isNonArticleUrl('https://www.a16z.news/p/the-venture-barbell-is-a-founder')).toBe(false);
		expect(isNonArticleUrl('https://example.com/post/123?page=2')).toBe(false);
	});
});

describe('isBinaryContentType', () => {
	it('detects binary media, document, and archive content types', () => {
		expect(isBinaryContentType('image/png')).toBe(true);
		expect(isBinaryContentType('image/jpeg; charset=binary')).toBe(true);
		expect(isBinaryContentType('image/webp')).toBe(true);
		expect(isBinaryContentType('image/svg+xml')).toBe(true);
		expect(isBinaryContentType('application/pdf')).toBe(true);
		expect(isBinaryContentType('application/octet-stream')).toBe(true);
		expect(isBinaryContentType('video/mp4')).toBe(true);
		expect(isBinaryContentType('audio/mpeg')).toBe(true);
		expect(isBinaryContentType('application/zip')).toBe(true);
		expect(isBinaryContentType('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe(true);
	});

	it('returns false for text, html, json, and empty strings', () => {
		expect(isBinaryContentType('text/html; charset=utf-8')).toBe(false);
		expect(isBinaryContentType('application/xhtml+xml')).toBe(false);
		expect(isBinaryContentType('application/json')).toBe(false);
		expect(isBinaryContentType('text/plain')).toBe(false);
		expect(isBinaryContentType('')).toBe(false);
	});
});
