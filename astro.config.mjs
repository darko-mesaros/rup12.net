import { defineConfig } from 'astro/config';
import { remarkReadingTime } from './src/utils/readingTime';
import rehypePrettyCode from 'rehype-pretty-code';
import rehypeImgSize from 'rehype-img-size';
import rehypeFigureCaption from './src/utils/rehypeFigureCaption.js';
import vercelStatic from '@astrojs/vercel';
import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';

// Amplify Gen 3 adapter. The site stays output: 'static'; only routes that
// export `prerender = false` (the view counter) become server code.
import amplify from '@aws-amplifygen3/adapter-astro';
import { readdirSync } from 'node:fs';

// Slugs the view counter accepts, read once at build time and inlined into the
// server code with Vite `define`. Requests for any other slug are not counted,
// so nobody can fill the table with made-up keys.
const postSlugs = readdirSync(new URL('./src/pages/posts/', import.meta.url))
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.slice(0, -'.md'.length));

const options = {
    // Specify the theme to use or a custom theme json, in our case
    // it will be a moonlight-II theme from
    // https://github.com/atomiks/moonlight-vscode-theme/blob/master/src/moonlight-ii.json
    // Callbacks to customize the output of the nodes
    //theme: json,
    onVisitLine(node) {
        // Prevent lines from collapsing in `display: grid` mode, and
        // allow empty lines to be copy/pasted
        if (node.children.length === 0) {
            node.children = [
                {
                    type: 'text',
                    value: ' '
                }
            ];
        }
    },
    onVisitHighlightedLine(node) {
        // Adding a class to the highlighted line
        node.properties.className = ['highlighted'];
    }
};

// https://astro.build/config
export default defineConfig({
  site: 'https://rup12.net',

    markdown: {
        syntaxHighlight: false,
        // Disable syntax built-in syntax hightlighting from astro
        rehypePlugins: [[rehypePrettyCode, options], [rehypeImgSize, { dir: "public" }], rehypeFigureCaption],
        remarkPlugins: [remarkReadingTime]
    },

    integrations: [react(), sitemap()],
    output: 'static',
    // 'ignore', not 'always'. Amplify strips the trailing slash before a request
    // reaches compute, so with 'always' Astro answers /dashboard/ (received as
    // /dashboard) with a redirect back to /dashboard/, forever. That broke the
    // counter, the dashboard and every 404. Pages are still built as
    // <slug>/index.html, and canonical URLs and the sitemap keep the slash.
    trailingSlash: 'ignore',

    adapter: amplify(),
    vite: {
        plugins: [tailwindcss()],
        define: {
            __POST_SLUGS__: JSON.stringify(postSlugs),
        },
        resolve: {
            // Use react-dom/server.edge instead of react-dom/server.browser for React 19.
            // Without this, MessageChannel from node:worker_threads needs to be polyfilled.
            alias: import.meta.env.PROD && {
                'react-dom/server': 'react-dom/server.edge',
            },
        },
    }
});
