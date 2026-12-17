// Copy post view counts from the Cloudflare KV namespace (PAGE_VIEWS) into the
// DynamoDB table that the Amplify counter uses. Safe to run any number of times:
//
//   just kv-sync --dry-run    # show what would change
//   just kv-sync              # apply
//
// Cloudflare keeps counting until DNS moves, so run it now and once more right
// after the DNS switch to pick up the last views counted on Cloudflare.
//
// Each DynamoDB item keeps two numbers:
//   views    every view: counted on Amplify, plus everything copied from KV
//   kvViews  the KV total at the last sync
// A sync adds (KV now - kvViews) to views and sets kvViews to KV now. Views that
// Amplify counted are never touched, and a second run with no new KV views
// changes nothing. The write is conditional on kvViews, so two syncs at once
// can't both add the same delta, and the live counter's ADD can run alongside.
//
// Needs `npx wrangler login` (Cloudflare) and the default AWS credentials.
// Options: --dry-run, --table <name>, --local (read local KV from `wrangler dev`, for testing).

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { ConditionalCheckFailedException, DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const local = args.includes('--local');
const tableIndex = args.indexOf('--table');
const table = tableIndex === -1 ? 'rup12-page-views' : args[tableIndex + 1];
if (!table) fail('--table needs a table name');

const PREFIX = 'views:';
// The same slugs the Amplify counter accepts: one per post file.
const knownSlugs = new Set(
	readdirSync(new URL('../src/pages/posts/', import.meta.url))
		.filter((file) => file.endsWith('.md'))
		.map((file) => file.slice(0, -'.md'.length)),
);

function fail(message) {
	console.error(`kv-sync: ${message}`);
	process.exit(1);
}

function wrangler(...wranglerArgs) {
	try {
		return execFileSync('npx', ['wrangler', ...wranglerArgs, local ? '--local' : '--remote'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		});
	} catch (error) {
		const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
		if (/not authenticated|wrangler login|CLOUDFLARE_API_TOKEN/i.test(output)) {
			fail('Wrangler is not signed in to Cloudflare. Run `npx wrangler login` first.');
		}
		fail(`wrangler ${wranglerArgs.join(' ')} failed:\n${output}`);
	}
}

/** Every views:<slug> key in KV and its count. */
function readKv() {
	const listing = wrangler('kv', 'key', 'list', '--binding', 'PAGE_VIEWS', '--prefix', PREFIX);
	// Wrangler can print a banner before the JSON, so parse from the first '['.
	const start = listing.indexOf('[');
	if (start === -1) fail(`unexpected output from kv key list:\n${listing}`);
	const keys = JSON.parse(listing.slice(start)).map((key) => key.name);

	const counts = new Map();
	for (const key of keys) {
		const raw = wrangler('kv', 'key', 'get', key, '--binding', 'PAGE_VIEWS', '--text').trim().split('\n').pop();
		const count = Number(raw);
		if (!Number.isSafeInteger(count) || count < 0) {
			console.warn(`kv-sync: skipping ${key}: value ${JSON.stringify(raw)} is not a count`);
			continue;
		}
		counts.set(key.slice(PREFIX.length), count);
	}
	return counts;
}

const dynamo = new DynamoDBClient({ region: 'us-west-2' });

async function syncSlug(slug, kvNow) {
	const { Item } = await dynamo.send(
		new GetItemCommand({ TableName: table, Key: { slug: { S: slug } }, ConsistentRead: true }),
	);
	const kvBefore = Item?.kvViews ? Number(Item.kvViews.N) : undefined;
	const viewsBefore = Item?.views ? Number(Item.views.N) : 0;
	const delta = kvNow - (kvBefore ?? 0);

	const row = { slug, kv: kvNow, synced: kvBefore ?? 0, delta, views: viewsBefore + Math.max(delta, 0) };
	if (delta === 0) return { ...row, action: 'unchanged' };
	if (delta < 0) return { ...row, views: viewsBefore, action: 'KV went down, skipped' };
	if (dryRun) return { ...row, action: 'would add' };

	try {
		await dynamo.send(
			new UpdateItemCommand({
				TableName: table,
				Key: { slug: { S: slug } },
				UpdateExpression: 'ADD #views :delta SET #kv = :kvNow',
				ConditionExpression: kvBefore === undefined ? 'attribute_not_exists(#kv)' : '#kv = :kvBefore',
				ExpressionAttributeNames: { '#views': 'views', '#kv': 'kvViews' },
				ExpressionAttributeValues: {
					':delta': { N: String(delta) },
					':kvNow': { N: String(kvNow) },
					...(kvBefore === undefined ? {} : { ':kvBefore': { N: String(kvBefore) } }),
				},
			}),
		);
	} catch (error) {
		if (error instanceof ConditionalCheckFailedException) {
			return { ...row, views: viewsBefore, action: 'changed during sync, run again' };
		}
		throw error;
	}
	return { ...row, action: 'added' };
}

const kv = readKv();
const rows = [];
const skipped = [];
for (const [slug, count] of kv) {
	if (knownSlugs.has(slug)) rows.push(await syncSlug(slug, count));
	else skipped.push(`${slug} (${count})`);
}

rows.sort((a, b) => b.views - a.views);
console.log(`${dryRun ? 'Dry run: ' : ''}KV ${local ? '(local)' : '(remote)'} -> DynamoDB ${table}`);
console.table(rows.map(({ slug, kv, synced, delta, views, action }) => ({ slug, kv, 'synced before': synced, delta, 'views after': views, action })));
if (skipped.length > 0) console.log(`Not posts, not copied: ${skipped.join(', ')}`);
const total = (key) => rows.reduce((sum, row) => sum + row[key], 0);
console.log(`KV total ${total('kv')}, added ${rows.filter((row) => row.delta > 0).reduce((sum, row) => sum + row.delta, 0)}${dryRun ? ' (dry run, nothing written)' : ''}`);
