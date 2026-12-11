// Server-side view counter, used by src/pages/api/track.ts and
// src/pages/dashboard.ts. These run as Amplify compute; everything else on the
// site is prerendered.
//
// Storage is the DynamoDB table from infra/ (one item per post: slug, views).
// The table name comes from TABLE_NAME, which only the production environment
// sets, so preview deployments never count anything.

import { DynamoDBClient, paginateScan, UpdateItemCommand } from '@aws-sdk/client-dynamodb';

const BOT_PATTERNS = /bot|crawler|spider|crawling|headless|curl|wget|python|go-http/i;
const VALID_SLUG = /^[a-z0-9-]+$/;
const KNOWN_SLUGS = new Set(__POST_SLUGS__);

// Created once per compute instance and reused across requests. Region and
// credentials come from the Amplify runtime (the environment's IAM role).
let client: DynamoDBClient | undefined;
function dynamo(): DynamoDBClient {
	client ??= new DynamoDBClient({});
	return client;
}

export function tableName(): string | undefined {
	return process.env.TABLE_NAME || undefined;
}

/** Same filter as the old Cloudflare Worker: drop obvious bots and requests with no Referer. */
export function looksLikeBot(request: Request): boolean {
	const userAgent = request.headers.get('user-agent') ?? '';
	const referer = request.headers.get('referer') ?? '';
	return BOT_PATTERNS.test(userAgent) || referer === '';
}

export type SlugCheck = 'ok' | 'invalid' | 'unknown';

export function checkSlug(slug: unknown): SlugCheck {
	if (typeof slug !== 'string' || !VALID_SLUG.test(slug)) return 'invalid';
	return KNOWN_SLUGS.has(slug) ? 'ok' : 'unknown';
}

/**
 * Add one view. `ADD` runs inside DynamoDB, so two views at the same moment
 * both count. The old KV counter read the value, then wrote value + 1, and
 * lost one of them. `ADD` on a missing item creates it with views = 1.
 */
export async function incrementViews(table: string, slug: string): Promise<void> {
	await dynamo().send(
		new UpdateItemCommand({
			TableName: table,
			Key: { slug: { S: slug } },
			UpdateExpression: 'ADD #views :one',
			ExpressionAttributeNames: { '#views': 'views' },
			ExpressionAttributeValues: { ':one': { N: '1' } },
		}),
	);
}

export interface PostViews {
	slug: string;
	views: number;
}

/** Every counted post, most viewed first. A Scan is fine at one item per post. */
export async function listViews(table: string): Promise<PostViews[]> {
	const rows: PostViews[] = [];
	const pages = paginateScan(
		{ client: dynamo() },
		{ TableName: table, ProjectionExpression: '#slug, #views', ExpressionAttributeNames: { '#slug': 'slug', '#views': 'views' } },
	);
	for await (const page of pages) {
		for (const item of page.Items ?? []) {
			const slug = item.slug?.S;
			if (slug) rows.push({ slug, views: Number(item.views?.N ?? 0) });
		}
	}
	return rows.sort((a, b) => b.views - a.views);
}
