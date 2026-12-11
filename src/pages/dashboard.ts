import type { APIRoute } from 'astro';
import { createHash, timingSafeEqual } from 'node:crypto';
import { listViews, tableName } from '@/utils/pageViews';

// Runs on every request as Amplify compute. The rest of the site is static.
export const prerender = false;

// The CDN must never keep a copy of this page: it ignores the Authorization
// header when caching, so a cached 200 would be served to anyone.
const noStore = { 'cache-control': 'private, no-store' };

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

/** Compare SHA-256 digests so the comparison takes the same time for any input length. */
function sameSecret(given: string, expected: string): boolean {
	const digest = (value: string) => createHash('sha256').update(value).digest();
	return timingSafeEqual(digest(given), digest(expected));
}

function authorized(request: Request): boolean {
	const expected = process.env.DASHBOARD_PASSWORD;
	if (!expected) return false; // not configured: nobody gets in

	const [scheme, encoded] = (request.headers.get('authorization') ?? '').split(' ');
	if (scheme !== 'Basic' || !encoded) return false;

	const decoded = Buffer.from(encoded, 'base64').toString('utf8');
	const separator = decoded.indexOf(':'); // the password itself may contain ':'
	if (separator === -1) return false;

	const user = decoded.slice(0, separator);
	const password = decoded.slice(separator + 1);
	return user === 'darko' && sameSecret(password, expected);
}

export const GET: APIRoute = async ({ request }) => {
	if (!authorized(request)) {
		return new Response('Unauthorized', {
			status: 401,
			headers: { ...noStore, 'www-authenticate': 'Basic realm="Dashboard"' },
		});
	}

	const table = tableName();
	if (!table) {
		return new Response('View counter is not configured in this environment.', { status: 404, headers: noStore });
	}

	let rows: string;
	try {
		rows = (await listViews(table))
			.map(({ slug, views }) => {
				const safe = escapeHtml(slug);
				return `<tr><td><a href="/posts/${safe}/">${safe}</a></td><td>${views}</td></tr>`;
			})
			.join('');
	} catch (error) {
		console.error('view counter: listing failed', { error });
		return new Response('Could not load page views.', { status: 503, headers: noStore });
	}

	const html = `<!DOCTYPE html>
<html>
<head><title>rup12.net | very basic dashboard</title>
<link rel="icon" type="image/png" href="/dashboard_favicon.png" />
<style>body{font-family:monospace;max-width:600px;margin:2rem auto}table{width:100%;border-collapse:collapse}td{padding:.4rem .8rem;border-bottom:1px solid #eee}td:last-child{text-align:right;font-weight:bold}</style>
</head>
<body>
<h2>Page Views</h2>
<table>${rows}</table>
</body></html>`;

	return new Response(html, { headers: { ...noStore, 'content-type': 'text/html; charset=utf-8' } });
};
