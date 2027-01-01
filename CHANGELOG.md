# Changelog

## 1.8.0 — One homepage
- Replace the topic chips with a single feed. Interests and liked topics now steer its Discovery part. Nothing in your settings is lost; your own categories become your own interests.
- Replace Shuffle and Refresh with **Fresh feed**. It shows saved videos you have not seen, and requests a page only when they run out or none match your interests. It never brings back a feed it just replaced.
- Show saved videos at once on Load more, then add more as they arrive.
- Turn off loading in advance until request volume has been tested for longer.
- Combine "I like this" and "More like this" into one lasting choice. It no longer opens a separate feed; the next related videos start from the video you chose.
- Changing interests no longer reloads the feed or requests anything.
- Fix searching refused topics when every topic of an interest was refused. Another interest is used, or no search is made.
- Never request anything when the background script cannot confirm the shared request limit. Saved videos are used, and a limit met in one tab still stops the others.
- Fix a page being requested twice when loading in advance had just failed.
- Remove saved category feeds from open tabs on update.
- Add ESLint, Prettier, web-ext and VS Code debugging for development, and run them in CI.
- No new permissions. Tested with a local stand-in for YouTube. Live verification of this version is pending.

## 1.7.1 — Fewer requests, calmer limits
- Share one request budget between all YouTube tabs: at most 10 in a minute, 30 in ten minutes and 90 in an hour. YouTube does not publish its limits, so these are cautious guesses.
- Request much less: a new feed needs about three pages instead of five, and a second tab uses what the first one loaded. Videos found by searches are reused for up to six hours.
- Collect topics gradually. A new feed starts with two searches, and later requests add more.
- Wait briefly when topics or settings change quickly, and load only the last choice.
- Load nothing in a background tab until you look at it, and prepare the next batch only when saved videos cannot fill most of it.
- Recognize YouTube's "unusual traffic" page even when it arrives as a normal page, and respect the waiting time YouTube gives.
- After a limit, pause every tab for 5 minutes, then longer after each further limit, up to 4 hours. The pause survives a restart. Mix Feed never retries by itself.
- Keep the feed on screen when a topic, setting or refresh cannot be loaded.
- Add an empty state with the remaining time and a retry button, hide Load more when there are no videos, and disable buttons that cannot work during a pause.
- Add a button that shows YouTube's own homepage during a pause.
- Fix Load more adding nothing when the saved videos only repeated titles already on screen.
- No new permissions. Tested with a local stand-in for YouTube. Live verification of this version is pending.

## 1.7.0 — Lasting preferences
Phase 2 of the [recommendation upgrade](docs/upgrade-plan.md).
- Add lasting feedback to the video menu: I like this, Less like this, Favourite channel, Not interested in this topic, and Why this video? Each choice has Undo.
- Use that feedback when ranking videos, planning searches and choosing starting points for similar videos. Liked topics are searched more often, but never for most searches. Disliked videos are a last resort, and refused topics are never searched or shown.
- Spend half of the unexpected searches close to topics you like, and half anywhere.
- Remember recommended videos for 30 days (adjustable, or off) and prefer ones you have not seen. Older ones may return.
- Keep preferences and memory separately for each YouTube account. An account that cannot be recognized saves nothing.
- Add "Your preferences" to the popup: review, change or remove every entry, clear the memory, or reset everything learned. After changing your profile picture you can move your old preferences yourself.
- Block channels by channel ID when YouTube provides one, so a block survives a rename.
- Keep all existing settings, block lists and consent choices. Videos opened before this version are still skipped.
- Replace a Music search that returned no recognizable songs.
- No new permissions. Signed-in YouTube verification remains pending.

## 1.6.1 — Load more fix
- Fix Load more doing nothing when clicked soon after the last batch was loaded or prepared. Every click now shows progress, then adds videos or explains why not, beside the button.
- Treat YouTube's redirect to its "unusual traffic" page as a temporary limit and wait, instead of sending more requests.
- Keep videos that arrived before a limit or a lost connection, and stop repeating requests that just failed.
- Limit how long a click can wait, so the button always becomes usable again.

## 1.6.0 — Ranked recommendations
Phase 1 of the [recommendation upgrade](docs/upgrade-plan.md).
- Rank candidates by page position, freshness, interests and new creators instead of picking at random. View counts are not used.
- Give every category at least ten subtopics, rotated between refreshes, and limit how many videos one search or starting video can supply.
- Keep the same creator and topic apart within a row, including while cards are still arriving.
- Leave out near-identical titles, while keeping numbered episodes.
- Read upload ages in the page language.
- Replace Music searches that returned few recognizable songs.
- Load two starting videos and two or more searches for a new mix. Later batches reuse the unused videos.
- No new permissions. Live YouTube verification remains pending.

## 1.5.0 — A smarter feed
- Add "More like this" to the video menu: a temporary feed built from one video, restored like any other feed.
- Skip videos already opened from Mix Feed, on by default, with an off switch and a clear button. Only video IDs are stored, locally.
- Explain similar and discovery picks on each card, and rename the "Random" label to "Discovery".
- Link channel names when YouTube provides the channel link.
- Ask once, above the feed, whether to hide YouTube's own recommendations.
- Load faster: request the pages a feed needs together, up to four at a time, and prepare the next batch before you reach the end of the feed.
- Allow Load more to fetch again after 3 seconds instead of 30, and show cards as they arrive when watch history is on and already loaded.
- Update the privacy notice. No new permissions. Live YouTube verification remains pending.

## 1.4.0 — Not for me
- Add a menu to every video to hide it, block its channel or block a word in titles, with Undo. Cards disappear without rebuilding the feed.
- Add minimum and maximum video length. A length limit also hides livestreams.
- Add a "Filters and blocked" section to the popup for reviewing and removing blocks.
- Do not use blocked subscription videos as starting points for similar videos.
- Fix the category row sliding under the toolbar while scrolling. Both rows now stay visible together, and categories scroll sideways in narrow windows.
- Store block lists in extension-local storage and update the privacy notice. No new permissions. Live YouTube verification remains pending.

## 1.3.2 — Cooldown fix and single source folder
- Fix the 60-second YouTube rate-limit cooldown restarting when a category or setting was changed before it ended.
- Keep the extension only in `extension/`. Version 1.3 had been added at the repository root while tests, packaging and the install steps still used 1.2.5.
- Update the toolbar tests and add regression tests for cooldowns, categories, interests and the Music filter. No new permissions. Live Firefox verification remains pending.

## 1.3.0–1.3.1 — Categories and interests
- Add category chips that open discovery-only feeds, including up to eight custom categories.
- Add discovery interests and an "unexpected searches" setting for the Discovery portion of All.
- Keep only recognizable songs in Music results, using titles, channel names and durations.
- Keep a separate session cache for each category, limited to eight, and remember the last selected category within the tab session.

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
