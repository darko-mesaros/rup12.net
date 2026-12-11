// Runs after `astro build` on Amplify (npm run build:amplify).
//
// 1. Sitemaps. The Amplify adapter copies dist/client into .amplify/static in
//    its astro:build:done hook. Astro runs the adapter's hooks before other
//    integrations, so @astrojs/sitemap writes sitemap-*.xml to dist/client
//    after the copy and the files never reach the deployment, while robots.txt
//    still points at them. Copy them over.
// 2. Cloudflare-only files. public/_worker.js and public/.assetsignore exist
//    for the Cloudflare Worker during the parallel run. Amplify would serve
//    them as plain files, so drop them from the Amplify output.

import { copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const clientDir = 'dist/client';
const staticDir = '.amplify/static';

if (!existsSync(staticDir)) {
	console.error(`amplify-postbuild: ${staticDir} is missing. Did astro build run with the Amplify adapter?`);
	process.exit(1);
}

const sitemaps = readdirSync(clientDir).filter((file) => /^sitemap-.*\.xml$/.test(file));
if (!sitemaps.includes('sitemap-index.xml')) {
	console.error(`amplify-postbuild: no sitemap-index.xml in ${clientDir}; robots.txt would point at a 404.`);
	process.exit(1);
}
for (const file of sitemaps) {
	copyFileSync(join(clientDir, file), join(staticDir, file));
}
console.log(`amplify-postbuild: copied ${sitemaps.join(', ')}`);

for (const file of ['_worker.js', '.assetsignore']) {
	rmSync(join(staticDir, file), { force: true });
}
console.log('amplify-postbuild: removed Cloudflare-only files from the Amplify output');
