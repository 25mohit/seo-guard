# SEONova Guard

[![npm version](https://img.shields.io/npm/v/%40seonova%2Fseo-guard)](https://www.npmjs.com/package/@seonova/seo-guard)

**[View / install on npm](https://www.npmjs.com/package/@seonova/seo-guard)** · [Latest GitHub release](https://github.com/25mohit/seo-guard/releases/latest) · [Contribute](#contributing) · [Report an issue](https://github.com/25mohit/seo-guard/issues)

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

This first release gets explicit routes and optional robots.txt and a single XML sitemap URL set. A sitemap with a malformed or non-absolute HTTP(S) location yields an incomplete capture and a `SITEMAP_INCOMPLETE` comparison error. It works with server-rendered Next.js output and other HTTP sites, not framework source analysis. It does not run JavaScript or evaluate actual browser-rendered content, crawl arbitrary links, follow sitemap indexes, authenticate protected previews, map issues back to source files, fully validate Schema.org vocabulary, or determine Google indexing/ranking. Preview canonical policy is intentionally strict. More sophisticated environment policies, sitemap-index support and source diagnostics are future work.

## Development

```sh
npm ci
npm test
npm pack --dry-run
```

The public API exports `capture`, `compare`, `extractPage` and `validateConfig` with TypeScript declarations. MIT licensed. Initial implementation developed with AI assistance under the repository owner's direction; contributors are encouraged to report reproducible issues and disclose material AI assistance.

## Contributing

First-time and experienced contributors are welcome. Start with the [open issues](https://github.com/25mohit/seo-guard/issues) and [open pull requests](https://github.com/25mohit/seo-guard/pulls) to avoid duplicating work. Issues marked **good first issue** or **help wanted** are useful starting points when available.

**Where to help:** Reproducible HTML/HTTP regression cases; CLI reliability and error handling; deterministic test fixtures; documentation and CI integration examples.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) and fork the repository from `master`.
2. Reproduce the issue locally, or explain your proposed improvement and how to test it. For larger changes, discuss the scope first.
3. Open a focused PR targeting `master`, with relevant tests and concise verification evidence. Note any limitations and disclose material AI assistance.

If you would like to collaborate on a task, describe the part you can contribute in the relevant issue. Agree on the scope with your collaborator, credit actual shared work using GitHub's [co-author guidance](https://docs.github.com/en/pull-requests/how-tos/commit-changes/creating-a-commit-with-multiple-authors), and keep reviews constructive. Use synthetic or explicitly authorized test URLs; never embed private metadata or credentials.

## Reusable GitHub Action

The repository also contains a composite action, **SEONova Guard - SEO Regression Check**. It builds the exact source at the action ref using its lockfile, so it does not republish or implicitly install a newer CLI release. Use a reviewed immutable commit SHA instead of the placeholder below.

Prerequisites: a checked-out project, Node.js 22.12+ and npm on a runner with Bash (Linux or macOS), a deployed authorized site, a reviewed baseline and route configuration in the project workspace.

```yaml
- name: Compare the deployed preview
  uses: 25mohit/seo-guard@<reviewed-action-commit-sha>
  with:
    origin: https://preview.example.com
    config: seo-guard.json
    baseline: .seo-guard/baseline.json
    allow-preview-noindex: 'false'
    fail-on-warning: 'false'
```

The action preserves the CLI's pass/fail behavior (exit 0/1/2). It sends no credentials and requires no GitHub write permissions. Both JSON input files must resolve to regular files inside the calling workspace. The origin must be HTTP(S) without credentials, a path, query or fragment. No output file or baseline is overwritten. The preview-noindex allowance is intentionally explicit; it does not hide canonical changes and a same-origin check cannot use it. Keep `allowPreviewNoindex` disabled in the config unless intended as well.

Run this only in a trusted workflow with the narrowest permissions and explicitly authorized target URLs. Do not pass untrusted PR text as an origin or use `pull_request_target` to check out and execute untrusted code. Guard output can contain metadata from the checked public pages; avoid URLs with secrets, private routes, or snapshots of sensitive content. The action is not yet listed in GitHub Marketplace.

## Contributors

Thank you to the contributors whose pull requests have been merged into this project. Select a card to visit their GitHub profile.

<table>
  <tr>
    <td align="center"><a href="https://github.com/rajumuke-dev"><img src="https://avatars.githubusercontent.com/u/51832944?v=4&amp;s=160" width="80" height="80" alt="rajumuke-dev"/><br/><strong>@rajumuke-dev</strong></a><br/><a href="https://github.com/25mohit/seo-guard/pull/3">PR #3</a></td>
    <td align="center"><a href="https://github.com/shi1720"><img src="https://avatars.githubusercontent.com/u/162955781?v=4&amp;s=160" width="80" height="80" alt="shi1720"/><br/><strong>@shi1720</strong></a><br/><a href="https://github.com/25mohit/seo-guard/pull/6">PR #6</a></td>
    <td align="center"><a href="https://github.com/yoursexybhavya"><img src="https://avatars.githubusercontent.com/u/287901446?v=4&amp;s=160" width="80" height="80" alt="yoursexybhavya"/><br/><strong>@yoursexybhavya</strong></a><br/><a href="https://github.com/25mohit/seo-guard/pull/10">PR #10</a></td>
  </tr>
</table>

Want to contribute? See [open issues](https://github.com/25mohit/seo-guard/issues) and [CONTRIBUTING.md](CONTRIBUTING.md).
