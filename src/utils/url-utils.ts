const EPHEMERAL_PARAMS = new Set([
	't',           // YouTube timestamp
	'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', // UTM tracking
	'ref', 'source', 'src',   // Referral
	'fbclid', 'gclid', 'dclid', 'msclkid', 'twclid', // Ad click IDs
	'mc_cid', 'mc_eid',       // Mailchimp
	'_ga', '_gl',             // Google Analytics
	'si',                     // YouTube share tracking
]);

export function normalizeUrl(url: string): string {
	try {
		const parsed = new URL(url);
		// Strip fragment identifiers — highlights on /page#section should
		// match /page (fixes #652).
		parsed.hash = '';
		const params = new URLSearchParams(parsed.search);
		for (const key of [...params.keys()]) {
			if (EPHEMERAL_PARAMS.has(key)) {
				params.delete(key);
			}
		}
		parsed.search = params.toString();
		return parsed.toString();
	} catch {
		return url;
	}
}

// Highlights are stored under the normalized URL, but older entries may still
// sit under the raw URL.
export function hasStoredHighlights(allHighlights: unknown, rawUrl: string): boolean {
	const all = (allHighlights || {}) as Record<string, { highlights?: unknown[] } | undefined>;
	const stored = all[normalizeUrl(rawUrl)] ?? all[rawUrl];
	return Array.isArray(stored?.highlights) && stored.highlights.length > 0;
}

const IMAGE_EXTENSIONS_RE = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|ico|jfif|tiff?)$/i;
const IMAGE_FORMAT_VALUES_RE = /^(?:jpe?g|png|gif|webp|avif)$/i;
const HTML_LIKE_EXTENSIONS_RE = /\.(?:html?|xhtml|php|aspx?|jsp)$/i;
const NON_ARTICLE_EXTENSIONS_RE = /\.(?:pdf|mp4|webm|mov|m4v|avi|mkv|mp3|wav|ogg|m4a|flac|aac|zip|tar|gz|tgz|bz2|xz|rar|7z|dmg|pkg|exe|msi|apk|deb|rpm|csv|tsv|xlsx?|docx?|pptx?|epub)$/i;

const BINARY_APPLICATION_TYPES = new Set([
	'application/pdf',
	'application/octet-stream',
	'application/zip',
	'application/x-zip-compressed',
	'application/gzip',
	'application/x-gzip',
	'application/x-tar',
	'application/x-rar-compressed',
	'application/x-7z-compressed',
	'application/epub+zip',
	'application/msword',
]);

export function isSafeHttpUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}

export function isImageUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

		if (IMAGE_EXTENSIONS_RE.test(parsed.pathname)) return true;

		if (parsed.hostname === 'substackcdn.com' && parsed.pathname.startsWith('/image/fetch/')) {
			return true;
		}

		if ((parsed.pathname === '/_next/image' || parsed.pathname.endsWith('/_next/image')) && parsed.searchParams.has('url')) {
			return true;
		}

		if (!HTML_LIKE_EXTENSIONS_RE.test(parsed.pathname)) {
			const format = parsed.searchParams.get('format') || parsed.searchParams.get('fm');
			if (format && IMAGE_FORMAT_VALUES_RE.test(format)) return true;
		}

		try {
			const decodedPath = decodeURIComponent(parsed.pathname);
			if (decodedPath !== parsed.pathname) {
				const innerMatch = decodedPath.match(/https?:\/\/\S+$/i);
				if (innerMatch) {
					const innerParsed = new URL(innerMatch[0]);
					if (IMAGE_EXTENSIONS_RE.test(innerParsed.pathname)) return true;
				}
			}
		} catch {
			// Ignore malformed percent-encoding in paths
		}

		return false;
	} catch {
		return false;
	}
}

export function isNonArticleUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
		if (isImageUrl(url)) return true;
		if (NON_ARTICLE_EXTENSIONS_RE.test(parsed.pathname)) return true;
		return false;
	} catch {
		return true;
	}
}

export function isBinaryContentType(contentType: string): boolean {
	if (!contentType) return false;
	const mime = contentType.split(';')[0].trim().toLowerCase();
	if (!mime) return false;
	return (
		mime.startsWith('image/') ||
		mime.startsWith('video/') ||
		mime.startsWith('audio/') ||
		mime.startsWith('font/') ||
		mime.startsWith('application/vnd.') ||
		BINARY_APPLICATION_TYPES.has(mime)
	);
}
