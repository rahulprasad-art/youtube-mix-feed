# Changelog

## 1.2.5 — Reload toolbar fix
- Mount the feed toolbar and loading placeholders before waiting for account recognition; preserve the toolbar while clearing private cards on account changes.
- Reattach the toolbar before the active, non-hidden homepage grid if YouTube reorders its children.
- Keep network actions disabled during foreground initialization; Turn off remains available.
- Add simulated cold-reload and grid-reordering regression tests. No new permissions or retention changes. Live Firefox verification remains pending.

## 1.2.4 — Session restoration and responsive controls
- Unknown-account claims no longer read or overwrite recognized-account session state; unknown data remains document-local. Briefly wait for delayed masthead recognition before falling back.
- Run stale-cache revalidation as a separately cancellable background job; release feed controls after foreground rendering. New foreground work, navigation and privacy changes invalidate old jobs.
- Wait for subscription settlement before progressively painting discovery results when subscriptions are enabled, preserving known subscription attribution.
- Emit separate foreground and revalidation performance records and synchronize README and privacy documentation.
- Add regression tests for unknown-account isolation, delayed account recognition, usable controls and cancellation during revalidation, and discovery attribution.

No new permissions or cross-tab sharing. Live Firefox testing and Mozilla lint remain pending.

## 1.2.3 — Progressive loading beta
- Begin eligible acquisition at document end, before the homepage grid appears when a recognizable account hint is available.
- Fill reserved card slots as independent sources arrive on initial history-disabled loads; preserve visible cards and complete quotas without duplicate IDs.
- Let Shuffle use eligible stale candidate pools and separately revalidate them.
- Separate foreground, revalidation, network-body, queue-wait and per-source timing data; remove misleading summed request duration.
- Coalesce duplicate in-flight requests within an operation; keep authenticated caches isolated by tab because avatar hints are not reliable account identities.
- Synchronize version badges, privacy notice and performance documentation; add regression tests for early mounting, progressive selection, cancellation and stale Shuffle.

No new permissions or undocumented JSON endpoints. Live Firefox benchmarking and Mozilla lint remain pending.

## 1.2.2 — Performance beta
- Fetch independent sources concurrently with a two-request limit per document, and adapt related/discovery requests to eligible quotas and creator diversity.
- Reuse stale nonempty candidate pools for up to 30 minutes only when watch-history access is disabled; refresh candidates without rearranging the restored feed.
- Coalesce intermediate session writes; use per-tab message queues with global privacy-clear barriers.
- Bound video parsing, prioritize initial thumbnails, and remove the fixed mount delay.
- Log aggregate local performance diagnostics; no telemetry or new permissions.
- Add regression tests for adaptive fetching, stale-cache limits, concurrency and privacy cleanup.

Live Firefox testing and comparative benchmarks remain pending.

## 1.2.1 — Stability beta
- Restore the previous ordered feed, including loaded batches, and attempt to restore its scroll position when returning to the homepage. Session snapshots expire after one hour and are bounded to 240 cards.
- Discard incompatible feed snapshots after changes to source weights, batch size or history consent.
- Use a local best-effort account hint to avoid restoring cached data after detectable account changes; unknown accounts do not share state across full document loads. Manual reset is still recommended after switching accounts.
- Show accessible loading placeholders and preserve existing cards when a refresh or shuffle fails.
- Add regression tests for snapshot sanitization, expiry, account isolation and stale position writes.
- Add pinned Firefox web-ext lint and tag-based unsigned package generation to GitHub Actions.

Live Firefox testing and Mozilla review remain pending. No new manifest permissions or runtime dependencies.

## 1.2.0 — Firefox beta
- Preserve recommendation pools, recent IDs, discovery rotation and request cooldowns across home/watch/home navigation using per-tab, memory-only Firefox session storage.
- Reject stale session writes; clear cached data on tab close, disable or watch-history consent changes. Retain only history video IDs when opted in.
- Prefer recent subscription uploads and fresh candidates across all enabled sources before repeating recommendations.
- Extract duration and live badges from thumbnail data in newer video lockups.
- Extend Load more using limited new related-video and discovery requests when fresh candidates run short.
- Throttle DOM observation and disconnect it outside the enabled homepage; avoid redundant visibility changes.
- Align category colours in the popup and video cards.
- Add session-broker regression tests and GitHub Actions checks; update privacy notice and release instructions.

### Known limitations
- YouTube renderer formats are undocumented; live Firefox/YouTube testing and Mozilla lint/review are still required.
- No cross-tab cache sharing, automatic account-switch detection or continuation API. Subscription-only feeds remain finite. Expired session entries are removed on access/save, not on a background timer.
- Mozilla data classification remains conservative pending confirmation. No Chromium support is intended.

## 1.1.0 — Firefox beta
- Configurable feed quotas, search-based discovery, deduplication, creator diversity, bounded fetching and optional watch history.
