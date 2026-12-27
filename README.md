# SEONova Guard

**Try a reproducible CI demo:** [Download the v0.1.1 example ZIP](https://github.com/25mohit/seo-guard/releases/download/v0.1.1/seonova-guard-ci-example-v0.1.1-public.zip), extract it, enter `seo-guard-ci-example`, and run `npm ci --ignore-scripts` followed by `npm test` (Node.js 22.12+). The pinned example uses synthetic loopback servers; nine local scenarios passed, including both a broken preview (exit 1) and corrected preview (exit 0). It includes optional GitHub Actions templates, not a published Marketplace action.

**Catch SEO regressions before you deploy.**

SEONova Guard compares the HTML and HTTP signals from known-good routes against a candidate release. It reports observable changes rather than assigning a subjective SEO score.

> Available on [npm](https://www.npmjs.com/package/@seonova/seo-guard). Open source, MIT licensed, no account or API key required.

## Quick start

Requires Node.js 22.12 or newer. Install as a development dependency in the project you wish to check. The package is a command-line tool; it fetches only the explicit URLs you configure, so it can complement an existing deployment or test pipeline.

```sh
npm install -D @seonova/seo-guard
npx seo-guard --version
npx seo-guard init --origin https://example.com
```

Edit `seo-guard.json` to list important routes (not only the home page):

```json
{
  "origin": "https://example.com",
  "paths": ["/", "/blog", "/blog/example"],
  "robots": "/robots.txt",
  "sitemap": "/sitemap.xml",
  "concurrency": 4,
  "timeoutMs": 10000,
  "maxBytes": 2000000
}
```

Capture a known-good production baseline, then compare a preview after deployment (replace the example hosts with URLs you own or are authorized to test):

```sh
npx seo-guard baseline --output .seo-guard/baseline.json
npx seo-guard check --origin https://preview.example.com
```

Example output:
```
ERROR NEW_NOINDEX /blog/example: Previously indexable route now has noindex
  false → true
ERROR CANONICAL_CHANGED /blog/example: Canonical changed
  ["https://example.com/blog/example"] → ["https://preview.example.com/blog/example"]
2 errors, 0 warnings
```

Actual output depends on captured evidence. The command does not change your source or deployment. The baseline is write-once by default; inspect changes before explicitly replacing it. For an intentionally noindexed preview, use `--allow-preview-noindex` only if the origin differs from the baseline. This does not hide canonical or robots.txt changes and cannot be used on the production origin. Canonical and hreflang destinations retain their full URLs, so a preview host replacing a production canonical triggers a regression.

## Checks

| Signal | Behavior |
|---|---|
| HTTP status | Flags failed or newly non-successful routes |
| Redirects | Reports changed chains and destinations |
| Indexability | Detects new robots meta or X-Robots-Tag noindex/none |
| robots.txt | Reports newly blocked Googlebot paths, if configured |
| Canonical | Flags URL changes |
| HTML metadata | Reports changed titles, descriptions and Open Graph title |
| H1 and hreflang | Reports changed heading and locale references |
| JSON-LD | Flags removed schema types or newly malformed JSON |
| Server HTML | Warns on large loss of visible text |
| Sitemap | Reports removed URL-set entries, if configured |

Exit codes: **0** no blocking regression, **1** blocking regression, **2** input or incomplete capture. Add `--fail-on-warning` for stricter CI. Use `--json` for structured results or `--output current.json` to save the current snapshot. Offline comparisons use `seo-guard compare --baseline baseline.json --current current.json`.

## Integrating SEONova Guard with other SEO work

This library detects changes between two explicit snapshots. It does not replace a full website audit: use your usual crawl and indexability tools to select meaningful routes, then use Guard in CI to catch regressions before releasing. See the [SEONova free SEO tools](https://seonova.io/tools) for complementary checks, and report reproducible CLI issues in the [GitHub issue tracker](https://github.com/25mohit/seo-guard/issues).

## CI integration

Run the check after your preview is deployed. Pin tested dependency versions and commit your lockfile. Use your own approved preview URL, not arbitrary pull-request text.

```yaml
- run: npm ci
- run: npx seo-guard check --origin "$PREVIEW_URL"
  env:
    PREVIEW_URL: ${{ steps.deploy.outputs.url }}
```

Store the approved baseline as a CI artifact or commit it only after inspecting for private routes or metadata. Do not include secrets in URLs or snapshots. The CLI is intended for authorized HTTP(S) targets, does not send telemetry, does not follow cross-origin redirects, and caps request concurrency, response sizes, redirect count and timeout.

## Limitations

This first release gets explicit routes and optional robots.txt and a single XML sitemap URL set. It works with server-rendered Next.js output and other HTTP sites, not framework source analysis. It does not run JavaScript or evaluate actual browser-rendered content, crawl arbitrary links, follow sitemap indexes, authenticate protected previews, map issues back to source files, fully validate Schema.org vocabulary, or determine Google indexing/ranking. Preview canonical policy is intentionally strict. More sophisticated environment policies, sitemap-index support and source diagnostics are future work.

## Development

```sh
npm ci
npm test
npm pack --dry-run
```

The public API exports `capture`, `compare`, `extractPage` and `validateConfig` with TypeScript declarations. MIT licensed. Initial implementation developed with AI assistance under the repository owner's direction; contributors are encouraged to report reproducible issues and disclose material AI assistance.
