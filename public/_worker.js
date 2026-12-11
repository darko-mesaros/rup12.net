const BOT_PATTERNS = /bot|crawler|spider|crawling|headless|curl|wget|python|go-http/i;
const VALID_SLUG = /^[a-z0-9-]+$/;

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function basicAuth(request, env) {
  const auth = request.headers.get("authorization") ?? "";
  const [scheme, encoded] = auth.split(" ");
  if (scheme !== "Basic" || !encoded) return false;
  const decoded = atob(encoded);
  const [user, pass] = decoded.split(":");
  return user === "darko" && pass === env.DASHBOARD_PASSWORD;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Paths match with and without the trailing slash: pages built for the
    // Amplify migration POST to /api/track/, cached older pages to /api/track.
    if ((url.pathname === "/api/track" || url.pathname === "/api/track/") && request.method === "POST") {
      const ua = request.headers.get("user-agent") ?? "";
      const referer = request.headers.get("referer") ?? "";

      if (BOT_PATTERNS.test(ua) || !referer) {
        return new Response(null, { status: 204 });
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return new Response(null, { status: 400 });
      }
      if (typeof body?.slug !== "string" || !VALID_SLUG.test(body.slug)) {
        return new Response(null, { status: 400 });
      }

      const key = `views:${body.slug}`;
      const current = parseInt((await env.PAGE_VIEWS.get(key)) ?? "0");
      await env.PAGE_VIEWS.put(key, String(current + 1));

      return new Response(null, { status: 204 });
    }

    if (url.pathname === "/dashboard" || url.pathname === "/dashboard/") {
      if (!basicAuth(request, env)) {
        return new Response("Unauthorized", {
          status: 401,
          headers: { "WWW-Authenticate": 'Basic realm="Dashboard"' },
        });
      }

      const keys = await env.PAGE_VIEWS.list({ prefix: "views:" });
      const rows = await Promise.all(
        keys.keys.map(async ({ name }) => {
          const count = await env.PAGE_VIEWS.get(name);
          const slug = name.replace("views:", "");
          const safeSlug = escapeHtml(slug);
          return `<tr><td><a href="/posts/${safeSlug}/">${safeSlug}</a></td><td>${count}</td></tr>`;
        })
      );
      rows.sort((a, b) => {
        const countA = parseInt(a.match(/<td>(\d+)<\/td>/)?.[1] ?? "0");
        const countB = parseInt(b.match(/<td>(\d+)<\/td>/)?.[1] ?? "0");
        return countB - countA;
      });

      const html = `<!DOCTYPE html>
<html>
<head><title>rup12.net | very basic dashboard</title>
<link rel="icon" type="image/png" href="/dashboard_favicon.png" />
<style>body{font-family:monospace;max-width:600px;margin:2rem auto}table{width:100%;border-collapse:collapse}td{padding:.4rem .8rem;border-bottom:1px solid #eee}td:last-child{text-align:right;font-weight:bold}</style>
</head>
<body>
<h2>Page Views</h2>
<table>${rows.join("")}</table>
</body></html>`;

      return new Response(html, { headers: { "content-type": "text/html" } });
    }

    return env.ASSETS.fetch(request);
  },
};
