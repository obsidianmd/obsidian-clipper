// @vitest-environment jsdom
import { describe, test, expect, beforeEach } from 'vitest';
import { extractRegionsHtmlForReader } from './region-extractor';

describe('extractRegionsHtmlForReader publisher cleanup', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	test('Substack (a16z.news & substack.com/inbox): strips Post UFI, duplicate title, bylines, heading Link buttons, and figure buttons while keeping subtitle and images', () => {
		const hero424 = 'https://substackcdn.com/image/fetch/$s_!OBj8!,w_424,c_limit,f_auto/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fhero.png';
		const hero1456 = 'https://substackcdn.com/image/fetch/$s_!OBj8!,w_1456,c_limit,f_auto/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fhero.png';
		const avatar = 'https://substackcdn.com/image/fetch/$s_!87gJ!,w_36,h_36,c_fill/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Favatar.png';

		document.body.innerHTML = `
			<div id="substack-article">
				<div class="post-header" role="region" aria-label="Post header">
					<h1 class="post-title published">The Venture Barbell is a Founder Preference</h1>
					<h3 class="subtitle">Venture responds to market forces</h3>
					<div aria-label="Post UFI" role="region">
						<div class="byline-wrapper">
							<a href="https://substack.com/@davidpgeorge" aria-label="View David George's profile">
								<picture><img src="${avatar}" alt="David George's avatar" width="36" height="36" /></picture>
							</a>
							<div>
								<a href="https://substack.com/@davidpgeorge">David George</a>
								<time datetime="2026-12-08T17:20:00.809Z">Dec 08, 2026</time>
							</div>
						</div>
						<div class="post-ufi">
							<button type="button" aria-label="Like (174)"><div class="label">174</div></button>
							<button type="button" aria-label="View comments (11)"><div class="label">11</div></button>
							<button type="button" aria-haspopup="menu"></button>
							<button type="button"><div class="label">Share</div></button>
						</div>
					</div>
				</div>
				<div class="body markup">
					<figure>
						<picture>
							<source type="image/webp" srcset="${hero424} 424w, ${hero1456} 1456w" sizes="100vw" />
							<img src="${hero1456}" srcset="${hero424} 424w, ${hero1456} 1456w" width="1456" height="648" alt="Venture chart" />
						</picture>
						<div class="image-link-expand">
							<button type="button">Restack</button>
							<button type="button">Expand</button>
						</div>
						<figcaption>Source: PitchBook &amp; a16z analysis</figcaption>
					</figure>
					<p>The barbell-ification of venture, and the rise of VC megafunds, is not some passive downstream effect of more capital entering venture.</p>
					<h4 id="heading-3" class="header-anchor-post">
						Of course founders want a VC who gives them power
						<div class="pencraft pc-display-flex header-anchor-parent">
							<div class="pencraft pc-display-contents">
								<div class="header-anchor" id="§of-course-founders"></div>
								<button type="button" aria-label="Link"><svg width="18" height="18"><path d="M10 13a5 5 0 0 0 7.54.54"/></svg></button>
							</div>
						</div>
					</h4>
					<p>Founders evaluate capital availability alongside distribution and technical network effects across the market.</p>
				</div>
			</div>
			<div id="substack-inbox-header">
				<h1 class="post-title">The Venture Barbell is a Founder Preference</h1>
				<h3 class="subtitle">Venture responds to market forces</h3>
				<div class="inbox-author-row">
					<img src="${avatar}" alt="David George's avatar" width="36" height="36" />
					<div><a href="https://substack.com/@davidpgeorge">David George</a><span>17 hours ago</span></div>
				</div>
				<p>The barbell-ification of venture, and the rise of VC megafunds, is not some passive downstream effect of more capital entering venture.</p>
			</div>
		`;

		const res = extractRegionsHtmlForReader(
			[document.getElementById('substack-article')!],
			'https://www.a16z.news/p/the-venture-barbell-is-a-founder',
			{ title: 'The Venture Barbell is a Founder Preference', author: 'David George', published: '2026-12-08T17:20:00+00:00' }
		);
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		expect(parsed.querySelector('h1')).toBeNull();
		expect(parsed.querySelector('h3.subtitle')?.textContent).toBe('Venture responds to market forces');
		expect(parsed.querySelectorAll('button').length).toBe(0);
		expect(res.html).not.toContain('174');
		expect(res.html).not.toContain('Share');
		expect(res.html).not.toContain('David George');
		expect(res.html).not.toContain('Dec 08, 2026');
		expect(parsed.querySelector('h4')?.textContent?.trim()).toBe('Of course founders want a VC who gives them power');
		expect(parsed.querySelector('h4 div')).toBeNull();
		expect(parsed.querySelector('figure img')?.getAttribute('srcset')).toBe(`${hero424} 424w, ${hero1456} 1456w`);
		expect(parsed.querySelector('figcaption')?.textContent).toContain('PitchBook');

		// Also verify unclassed Substack Inbox byline row deduplication
		const inboxRes = extractRegionsHtmlForReader(
			[document.getElementById('substack-inbox-header')!],
			'https://substack.com/inbox/post/228429896',
			{ title: 'The Venture Barbell is a Founder Preference', author: 'David George' }
		);
		const inboxParsed = new DOMParser().parseFromString(inboxRes.html, 'text/html');
		expect(inboxParsed.querySelector('h3.subtitle')?.textContent).toBe('Venture responds to market forces');
		expect(inboxRes.html).not.toContain('17 hours ago');
		expect(inboxRes.html).not.toContain('David George');
		expect(inboxRes.html).toContain('barbell-ification of venture');
	});

	test('New York Times: keeps deck and clickable figure image while removing byline, share tools, and heading anchors', () => {
		document.body.innerHTML = `
			<article id="nyt-article">
				<header>
					<h1>Global Chip Demand Reshapes Supply Chains</h1>
					<p id="article-summary">Semiconductor makers are investing billions in new fabrication plants across three continents.</p>
					<div class="byline-block">
						<span class="byline">By Jane Doe and John Smith</span>
						<time datetime="2026-12-09">Dec. 9, 2026</time>
					</div>
					<div data-testid="share-tools">
						<button type="button">Share full article</button>
						<button type="button">Save</button>
					</div>
				</header>
				<figure>
					<button type="button" aria-label="Expand image">
						<img src="/images/2026/fab.jpg" width="1200" height="800" alt="Cleanroom" />
					</button>
					<figcaption>A cleanroom facility in Arizona. Credit: NYT</figcaption>
				</figure>
				<section>
					<h2>Capacity Targets <a href="#capacity-targets" class="anchor">#</a></h2>
					<p>Executives expect domestic wafer output to double within four years as governments finalize subsidy packages.</p>
				</section>
			</article>
		`;

		const res = extractRegionsHtmlForReader(
			[document.getElementById('nyt-article')!],
			'https://www.nytimes.com/2026/12/09/business/chips.html',
			{ title: 'Global Chip Demand Reshapes Supply Chains', author: 'Jane Doe, John Smith', published: '2026-12-09' }
		);
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		expect(parsed.querySelector('h1')).toBeNull();
		expect(parsed.querySelector('#article-summary')?.textContent).toContain('Semiconductor makers');
		expect(res.html).not.toContain('By Jane Doe');
		expect(res.html).not.toContain('Share full article');
		expect(parsed.querySelectorAll('button').length).toBe(0);
		expect(parsed.querySelector('figure img')?.getAttribute('src')).toBe('https://www.nytimes.com/images/2026/fab.jpg');
		expect(parsed.querySelector('figcaption')?.textContent).toContain('Arizona');
		expect(parsed.querySelector('h2')?.textContent?.trim()).toBe('Capacity Targets');
		expect(parsed.querySelector('h2 a')).toBeNull();
	});

	test('Financial Times: keeps standfirst, body paragraphs, and data tables while removing byline and Save/Share/Gift buttons', () => {
		document.body.innerHTML = `
			<div id="ft-story">
				<div class="o-topper">
					<h1>European Bond Yields Climb Ahead of Rate Decision</h1>
					<p class="o-topper__standfirst">Investors weigh sticky services inflation against sluggish industrial output.</p>
					<div class="n-content-byline">
						<span>Alice Walker in Frankfurt</span>
						<time datetime="2026-12-09T09:00:00Z">December 9, 2026</time>
					</div>
					<div class="share-bar">
						<button type="button">Save</button>
						<button type="button">Share</button>
						<button type="button">Gift</button>
						<button type="button">Follow</button>
					</div>
				</div>
				<div class="n-content-body">
					<p>Benchmark ten-year yields rose six basis points in early trading after policymakers signaled caution over rapid easing.</p>
					<table>
						<thead><tr><th>Country</th><th>10Y Yield</th></tr></thead>
						<tbody><tr><td>Germany</td><td>2.42%</td></tr></tbody>
					</table>
				</div>
			</div>
		`;

		const res = extractRegionsHtmlForReader(
			[document.getElementById('ft-story')!],
			'https://www.ft.com/content/123456',
			{ title: 'European Bond Yields Climb Ahead of Rate Decision', author: 'Alice Walker', published: '2026-12-09' }
		);
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		expect(parsed.querySelector('h1')).toBeNull();
		expect(parsed.querySelector('.o-topper__standfirst')?.textContent).toContain('sticky services inflation');
		expect(res.html).not.toContain('Alice Walker');
		expect(parsed.querySelectorAll('button').length).toBe(0);
		expect(parsed.querySelector('table')?.textContent).toContain('2.42%');
		expect(res.html).toContain('Benchmark ten-year yields');
	});

	test('VnExpress: strips header-content date bar and social_pin while preserving sapo, lazy photos, and bottom author signature', () => {
		document.body.innerHTML = `
			<div class="sidebar-1" id="vne-post">
				<div class="header-content width_common">
					<ul class="breadcrumb"><li><a href="/thoi-su">Thời sự</a></li></ul>
					<span class="date">Thứ năm, 10/12/2026, 08:45 (GMT+7)</span>
				</div>
				<h1 class="title-detail">UAV Việt Nam kéo cờ bay qua khán đài</h1>
				<p class="description">Hà Nội - Lần đầu tiên, đội hình 19 máy bay không người lái do Việt Nam chế tạo bay trình diễn chào mừng lễ khai mạc.</p>
				<article class="fck_detail">
					<p class="Normal">Sáng 10/12, lễ khai mạc triển lãm diễn ra trang trọng với sự tham dự của đông đảo đại biểu trong nước và quốc tế.</p>
					<figure>
						<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" data-src="/uploads/uav-demo.jpg" width="1200" height="800" alt="UAV" />
						<figcaption>Đội hình UAV trình diễn sáng 10/12.</figcaption>
					</figure>
					<p class="Normal"><strong>Sơn Hà</strong></p>
				</article>
				<div class="social_pin">
					<button type="button">Chia sẻ</button>
					<button type="button">Lưu bài</button>
				</div>
			</div>
		`;

		const res = extractRegionsHtmlForReader(
			[document.getElementById('vne-post')!],
			'https://vnexpress.net/uav-viet-nam-5154365.html',
			{ title: 'UAV Việt Nam kéo cờ bay qua khán đài', author: 'Sơn Hà', published: '2026-12-10T08:45:00+07:00' }
		);
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		expect(parsed.querySelector('.header-content')).toBeNull();
		expect(parsed.querySelector('.social_pin')).toBeNull();
		expect(parsed.querySelector('h1')).toBeNull();
		expect(parsed.querySelector('p.description')?.textContent).toContain('đội hình 19 máy bay');
		expect(parsed.querySelector('img')?.getAttribute('src')).toBe('https://vnexpress.net/uploads/uav-demo.jpg');
		expect(parsed.querySelector('figcaption')?.textContent).toContain('Đội hình UAV');
		expect(res.html).toContain('Sơn Hà');
	});

	test('Medium: keeps subtitle and role=button picture while stripping author meta, Member-only story, and engagement buttons', () => {
		document.body.innerHTML = `
			<article id="medium-post">
				<h1 data-testid="storyTitle">Designing Resilient Distributed Queues</h1>
				<h2 class="pw-subtitle-paragraph">Lessons from processing ten billion daily events</h2>
				<div class="author-bar">
					<div data-testid="authorPhoto"><img src="https://miro.medium.com/avatar.jpg" width="44" height="44" alt="Chris Lee" /></div>
					<span data-testid="authorName">Chris Lee</span>
					<span data-testid="storyReadTime">7 min read</span>
					<span data-testid="storyPublishDate">Nov 12, 2026</span>
					<p>Member-only story</p>
					<button type="button" data-testid="headerClapButton">420</button>
					<button type="button" data-testid="headerBookmarkButton">Bookmark</button>
					<button type="button">Listen</button>
					<button type="button">Share</button>
				</div>
				<figure>
					<div role="button" tabindex="0">
						<picture>
							<source srcset="https://miro.medium.com/v2/resize:fit:1400/format:webp/queue.png 1x, https://miro.medium.com/v2/resize:fit:2800/format:webp/queue.png 2x" />
							<img src="https://miro.medium.com/v2/resize:fit:1400/queue.png" width="1400" height="720" alt="Architecture diagram" />
						</picture>
					</div>
					<figcaption>Queue partitioning architecture</figcaption>
				</figure>
				<p>Backpressure propagation ensures upstream producers throttle cleanly when downstream consumers encounter transient storage latency.</p>
			</article>
		`;

		const res = extractRegionsHtmlForReader(
			[document.getElementById('medium-post')!],
			'https://medium.com/@chrislee/resilient-queues-123',
			{ title: 'Designing Resilient Distributed Queues', author: 'Chris Lee', published: '2026-11-12' }
		);
		const parsed = new DOMParser().parseFromString(res.html, 'text/html');

		expect(parsed.querySelector('h1')).toBeNull();
		expect(parsed.querySelector('.pw-subtitle-paragraph')?.textContent).toContain('ten billion daily events');
		expect(res.html).not.toContain('Chris Lee');
		expect(res.html).not.toContain('7 min read');
		expect(res.html).not.toContain('Member-only story');
		expect(parsed.querySelectorAll('button').length).toBe(0);
		expect(parsed.querySelector('figure picture img')?.getAttribute('src')).toBe('https://miro.medium.com/v2/resize:fit:1400/queue.png');
		expect(parsed.querySelector('figcaption')?.textContent).toBe('Queue partitioning architecture');
		expect(res.html).toContain('Backpressure propagation');
	});

	test('Safety edge cases: never wipes standalone byline, unwraps long FAQ button text, and preserves picked comments', () => {
		// 1. Selecting only a standalone byline block does not wipe wrapper empty
		document.body.innerHTML = `
			<div id="only-byline" class="byline-wrapper">
				<span data-testid="authorName">David George</span>
				<time>Dec 08, 2026</time>
			</div>
		`;
		const onlyByline = extractRegionsHtmlForReader(
			[document.getElementById('only-byline')!],
			'https://example.com/',
			{ author: 'David George' }
		);
		expect(onlyByline.html).toContain('David George');

		// 2. Long FAQ accordion button (> 40 chars) unwraps text instead of deleting
		document.body.innerHTML = `
			<section id="faq">
				<button type="button">How do multi-region failover guarantees work across active clusters in production?</button>
				<p>Each region maintains an independent quorum while replicating state asynchronously.</p>
			</section>
		`;
		const faq = extractRegionsHtmlForReader([document.getElementById('faq')!], 'https://example.com/');
		expect(faq.html).not.toContain('<button');
		expect(faq.html).toContain('How do multi-region failover guarantees work across active clusters in production?');

		// 3. Picked comment retains commenter name & timestamp even when matching author metadata
		document.body.innerHTML = `
			<div id="picked-comment" class="comment">
				<div class="byline"><a href="/u/david">David George</a> <time>2 hours ago</time></div>
				<p>Great point about capital allocation across seed versus growth stages.</p>
			</div>
		`;
		const commentRes = extractRegionsHtmlForReader(
			[document.getElementById('picked-comment')!],
			'https://example.com/',
			{ author: 'David George' }
		);
		expect(commentRes.html).toContain('David George');
		expect(commentRes.html).toContain('2 hours ago');
		expect(commentRes.html).toContain('capital allocation');
	});
});
