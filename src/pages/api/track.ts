import type { APIRoute } from 'astro';
import { checkSlug, incrementViews, looksLikeBot, tableName } from '@/utils/pageViews';

// Runs on every request as Amplify compute. The rest of the site is static.
export const prerender = false;

// The post layout POSTs { slug } here once per tab session. The browser ignores
// the response, so the status codes are only for logs and metrics.
const noStore = { 'cache-control': 'no-store' };
const reply = (status: number) => new Response(null, { status, headers: noStore });

export const POST: APIRoute = async ({ request }) => {
	if (looksLikeBot(request)) return reply(204);

	let slug: unknown;
	try {
		({ slug } = (await request.json()) as { slug?: unknown });
	} catch {
		return reply(400);
	}

	const check = checkSlug(slug);
	if (check === 'invalid') return reply(400);
	// A well-formed slug that isn't a post: accept quietly, store nothing.
	if (check === 'unknown') return reply(204);

	// Only production sets TABLE_NAME. Preview deployments count nothing.
	const table = tableName();
	if (!table) return reply(204);

	try {
		await incrementViews(table, slug as string);
	} catch (error) {
		console.error('view counter: increment failed', { slug, error });
		return reply(503);
	}
	return reply(204);
};
