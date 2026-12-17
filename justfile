# Create a new blog post with frontmatter scaffolding
new-post name:
    #!/usr/bin/env sh
    FILE="src/pages/posts/{{name}}.md"
    DATE=$(date +%Y-%m-%d)
    printf -- '---\nlayout: ../../layouts/post.astro\ntitle: ""\nauthor: "Darko"\ndescription: ""\nexcerpt: ""\ntags: []\nimage:\n  src:\n  alt:\npubDate: %s\nisPinned: false\n---\n\n' "$DATE" > "$FILE"
    echo "Created $FILE"

# Generate llms.txt and place it in public/
llms:
    elelem . && mv llms.txt public/llms.txt

# Generate retro versions of the site
retro:
    goback . --style 90s
    goback . --style 80s

# Smoke-test a deployment: pages, redirects, 404s, content types, view counter (adds no views)
verify base="https://rup12.net":
    ./scripts/verify-site.sh {{base}}

# Copy view counts from Cloudflare KV to DynamoDB; safe to rerun (needs `npx wrangler login`). Try --dry-run first.
kv-sync *args:
    node scripts/sync-kv-views.mjs {{args}}

# Show what a deploy of the view counter stack (DynamoDB table + Amplify roles) would change
infra-diff:
    cd infra && npm ci --no-audit --no-fund && npx cdk diff

# Deploy the view counter stack to us-west-2
infra-deploy:
    cd infra && npm ci --no-audit --no-fund && npx cdk deploy

# Export resume to PDF using headless Chromium via Puppeteer
resume-pdf output="public/resume/resume.pdf":
    node scripts/resume-to-pdf.mjs {{output}}
