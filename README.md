# rup12.net - blog stack

Personal blog by repo! Here be shenanigans! Live at **[rup12.net](https://rup12.net)** 🚀

---

## Stack

| Layer | Technology |
|---|---|
| Framework | [Astro](https://astro.build) v5 (static output) |
| Styling | Tailwind CSS v4 |
| Hosting | AWS Amplify Gen 3 (`rup12.amplify.app`), and Cloudflare Workers until DNS moves |
| Read tracking | Amazon DynamoDB on Amplify (`infra/`), Cloudflare KV (`PAGE_VIEWS`) on Cloudflare |
| Syntax highlighting | rehype-pretty-code |
| RSS / Sitemap | `@astrojs/rss`, `@astrojs/sitemap` |

---

## Architecture

The site is moving from Cloudflare to **AWS Amplify Gen 3**. Until DNS moves, both hosts build from the same commit and serve the same pages: rup12.net is still Cloudflare, and Amplify serves `https://rup12.amplify.app`.

### Amplify Gen 3

- Astro builds with the Amplify adapter (`@aws-amplifygen3/adapter-astro`). The site stays `output: 'static'`: every page is prerendered, and only `src/pages/api/track.ts` and `src/pages/dashboard.ts` (`prerender = false`) run as server code.
- `amplify.jsonc` holds the build settings. The build runs `npm run build:amplify`, which is `astro build` plus `scripts/amplify-postbuild.mjs`. That script copies the sitemaps into the deployment (the adapter copies files before `@astrojs/sitemap` writes them) and drops the Cloudflare-only files.
- `trailingSlash` is `'ignore'`. Amplify strips the slash before a request reaches server code, so `'always'` made Astro redirect `/dashboard/` to itself forever. Pages are still built as `<slug>/index.html`, and canonical URLs and the sitemap keep the slash.
- Tags with a space (`home office`) only work through `%20` rewrites in `amplify.jsonc`. The post-build script fails the build if one is missing and prints the lines to add.
- `infra/` is a CDK stack with the DynamoDB table and an IAM role per Amplify environment. Production may update and scan the table. Preview may only write its own logs, so preview builds never touch the counter.
- Environment variables: `TABLE_NAME` and the secret `DASHBOARD_PASSWORD` on production only, `PUPPETEER_SKIP_DOWNLOAD=true` on both so `npm ci` doesn't download Chrome on every build.

### Cloudflare Worker (until DNS moves)

This is a **Cloudflare Worker**, not Cloudflare Pages. That distinction matters:

- Astro writes static files to `dist/client/` (the adapter's layout)
- `wrangler.jsonc` is the source of truth for deployment config
- The worker entrypoint is `public/_worker.js`, Astro copies it to `dist/client/` at build time
- `public/.assetsignore` contains `_worker.js` to prevent it being served as a static asset
- Static assets are served via `env.ASSETS.fetch(request)` passthrough in the worker

### Worker responsibilities (`public/_worker.js`)

- `POST /api/track`: silent read counter (writes to KV, filters bots, deduplicates per session via `sessionStorage`)
- `GET /dashboard`: basic-auth protected page view dashboard (reads from KV, sorted by count)
- Everything else: passes through to static assets

---

## Features

- **Retro modes**: every post has an 80s (plain `.txt`) and 90s (raw `.html`) version, generated via [`goback`](https://github.com/darko-mesaros/tools) and served from `public/80s/` and `public/90s/`
- **Reading time**: calculated at build time via a remark plugin
- **RSS feed**: at `/rss.xml`
- **Sitemap**: auto-generated
- **SEO/AEO**: canonical URLs, JSON-LD `BlogPosting` schema, Open Graph tags, Twitter card tags
- **llms.txt**: structured content index for LLM/AI crawlers, generated via [`elelem`](https://github.com/darko-mesaros/tools)
- **No-slash URLs**: already-indexed links like `/posts/vim-spellchecker` still work. Cloudflare redirects them (307) to the slash form, and Amplify serves the page directly, with a canonical link to the slash form
- **Resume page**: at `/resume` with 4 switchable themes: default, IE5, NES, Teletext

---

## Local Development

```bash
npm install
npm run dev        # dev server at localhost:4321
npm run build      # type-check + build to dist/
```

---

## Deployment

Cloudflare deploys automatically on push to `main` via its Git integration.

Amplify is connected to this repository through the AWS Amplify GitHub App:

- A push to `main` deploys the `production` environment (https://rup12.amplify.app).
- A pull request from a branch in this repository deploys the `preview` environment (https://preview-23cg--rup12.amplify.app), and Amplify comments on the PR with the deployment.
- Pushes to other branches without a PR don't deploy, so each commit builds once.
- Pull requests from forks never build. They would run untrusted code with the environment's role.
- Put `[skip amplify]` in a commit message to skip the Amplify build.

To deploy local files by hand (AWS CLI 2.43 or later, region `us-west-2`):
```bash
aws amplifygen3 deploy --env preview
aws amplifygen3 deploy --env production
```

Check a deployment (pages, redirects, 404s, content types, the counter; adds no views):
```bash
just verify https://rup12.amplify.app
just verify https://rup12.net
```

Manual Cloudflare deploy:
```bash
npm run build
npx wrangler deploy
```

> **Note to self:** Always update `compatibility_date` in `wrangler.jsonc` when deploying after a long gap.

---

## New Post

Use the `just` recipe to scaffold a new post with frontmatter:

```bash
just new-post my-post-slug
```

This creates a `src/pages/posts/my-post-slug.md` with the standard frontmatter template based off previous posts. I should likely keep this updated if the front matter changes.

---

## Retro Versions - sure why not

This is a work in progress, but I build local tools (you can find them [here](https://github.com/darko-mesaros/tools)) that convert my markdowns in to 90s and 80s looking websites. It's flaky at best, but it's an experiment.

Regenerate the 80s/90s static versions of all posts.
```bash
just retro
```

## Hello our AI overlords

Regenerate `llms.txt`:

```bash
just llms
```

---

## Read Tracking

The counter fires once per tab session (using `sessionStorage`) and drops bot traffic. The post layout POSTs `{ slug }` to `/api/track/`.

On Amplify, views go to the DynamoDB table `rup12-page-views` (one item per post, atomic `ADD`, only slugs of real posts). The dashboard is at `/dashboard/` (basic auth, user `darko`).

```bash
# All counts
aws dynamodb scan --region us-west-2 --table-name rup12-page-views

# Deploy or change the table and roles
just infra-diff
just infra-deploy
```

On Cloudflare, views go to the KV namespace `PAGE_VIEWS`:

```bash
# List all tracked posts
npx wrangler kv key list --binding PAGE_VIEWS --remote

# Get count for a specific post
npx wrangler kv key get "views:<slug>" --binding PAGE_VIEWS --remote
```

The Cloudflare dashboard is at `/dashboard` (basic auth required).

`just kv-sync` copies the KV counts into DynamoDB (`scripts/sync-kv-views.mjs`, needs `npx wrangler login`). It's safe to rerun: each item stores the KV total it last copied as `kvViews` and only adds the difference, so views counted on Amplify are kept. Cloudflare keeps counting until DNS moves, so run it once more right after the DNS switch. Use `just kv-sync --dry-run` to preview.

---

## License

[MIT](LICENSE)
