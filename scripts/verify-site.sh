#!/usr/bin/env bash
# Smoke-test a deployment of the blog. Run it against both hosts while they run
# side by side, and again after the DNS move:
#
#   just verify https://rup12.net
#   just verify https://rup12.amplify.app
#
# Read-only: the counter checks use requests that the counter rejects or
# ignores, so they never add a view.
set -uo pipefail

base="${1:?usage: verify-site.sh <base-url>}"
base="${base%/}"
host="${base#*://}"
ua='Mozilla/5.0 (X11; Linux aarch64) rup12-verify'
failures=0

pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

# check <description> <expected-status-regex> <curl args...>
check() {
	local what="$1" want="$2"
	shift 2
	local got
	got=$(curl -s -o /dev/null -w '%{http_code}' -A "$ua" "$@")
	if [[ "$got" =~ ^($want)$ ]]; then pass "$what ($got)"; else fail "$what: got $got, want $want"; fi
}

# content_type <path> <expected-regex>
content_type() {
	local got
	got=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' -A "$ua" "$base$1")
	if [[ "$got" =~ ^200\ ($2) ]]; then pass "$1 is ${got#200 }"; else fail "$1: got '$got', want 200 $2"; fi
}

echo "Verifying $base"

echo "Pages"
check "front page" 200 "$base/"
sitemap=$(curl -s -A "$ua" "$base/sitemap-0.xml")
mapfile -t urls < <(grep -o '<loc>[^<]*</loc>' <<<"$sitemap" | sed -e 's/<[^>]*>//g' -e "s#https://rup12.net#$base#")
if ((${#urls[@]} == 0)); then
	fail "sitemap-0.xml lists no URLs"
else
	bad=$(printf '%s\n' "${urls[@]}" |
		xargs -P 8 -I{} curl -s -o /dev/null -w '%{http_code} {}\n' -A "$ua" {} |
		grep -v '^200 ' || true)
	if [[ -z "$bad" ]]; then pass "all ${#urls[@]} sitemap URLs return 200"; else
		fail "sitemap URLs not returning 200:"
		printf '        %s\n' "$bad"
	fi
fi

echo "Redirects and errors"
# Cloudflare redirects the no-slash form to the slash form; Amplify serves the
# page directly (its canonical link still names the slash form). Both are fine.
loc=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -A "$ua" "$base/posts/write-your-mcps-in-rust")
if [[ "$loc" =~ ^(200\ |30[1278]\ .*/posts/write-your-mcps-in-rust/$) ]]; then pass "no-slash URL works (${loc%% *})"; else fail "no-slash URL: got '$loc'"; fi
check "missing page is 404" 404 "$base/this-page-does-not-exist/"
check "missing file is 404" 404 "$base/post-content/does-not-exist.png"
if curl -s -A "$ua" "$base/this-page-does-not-exist/" | grep -q 'There is nothing at this address'; then
	pass "404 page body is the site's own page"
else
	fail "404 page body is not the site's own page"
fi
check "worker source is not served" 404 "$base/_worker.js"
if [[ "$base" == https://* ]]; then
	loc=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -A "$ua" "http://$host/")
	if [[ "$loc" =~ ^30[1278]\ https:// ]]; then pass "http redirects to https (${loc%% *})"; else fail "http to https: got '$loc'"; fi
fi

echo "Files and content types"
content_type /sitemap-index.xml 'application/xml|text/xml'
content_type /rss.xml 'application/xml|text/xml|application/rss\+xml'
content_type /rss/styles.xsl 'application/xml|text/xml|application/xslt\+xml|text/xsl'
content_type /robots.txt 'text/plain'
content_type /llms.txt 'text/plain'
content_type /about.md 'text/markdown|text/plain'
content_type /80s/index.txt 'text/plain'
content_type /90s/ 'text/html'
content_type /resume/ 'text/html'
content_type /resume/bedstead.otf 'font/otf|font/opentype|application/font-sfnt|application/vnd.ms-opentype|application/x-font-otf'
content_type /resume/resume.pdf 'application/pdf'

echo "View counter (no views are added)"
check "bot user agent is ignored" 204 -X POST -A 'curl/8' -H 'content-type: application/json' \
	-H "referer: $base/" --data '{"slug":"write-your-mcps-in-rust"}' "$base/api/track/"
check "invalid slug is rejected" 400 -X POST -H 'content-type: application/json' \
	-H "referer: $base/" --data '{"slug":"Not A Slug"}' "$base/api/track/"
check "GET on the counter is not a server error" '[1-4][0-9][0-9]' "$base/api/track/"
check "dashboard asks for a password" 401 "$base/dashboard/"
check "dashboard rejects a wrong password" 401 -u 'darko:wrong-password' "$base/dashboard/"

echo
if ((failures == 0)); then echo "All checks passed for $base"; else echo "$failures check(s) failed for $base"; fi
exit $((failures > 0))
