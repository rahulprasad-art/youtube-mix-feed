# Recommendation upgrade plan

Goal: a YouTube homepage with relevant, varied and personal picks that needs no setup. Relevance, variety and control come before watch time.

Each phase is finished and checked before the next one starts.

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Ranking, subtopics, diversity, duplicate prevention | Done in 1.6.0 |
| 2 | Lasting feedback, topic and creator preferences, recommendation memory, adjacent discovery | Done in 1.7.0 |
| 2b | Request budget, cooldowns, empty and paused states | Done in 1.7.1 |
| 2c | One homepage, Fresh feed, no loading in advance | Done in 1.8.0 |
| 3 | Presets, cards, homepage filters | Next |
| 4 | Popup redesign, preference and interest management, onboarding | Planned |
| 5 | Profiling, Firefox compatibility, accessibility, privacy review | Planned |

## How the code is divided

| Concern | Where | Notes |
| --- | --- | --- |
| Topic catalogue, search planning | `extension/topics.js` | `planSearch()` rotates interests, subtopics and searches, and returns `null` when all are blocked |
| Scoring, diversity, ordering | `extension/ranking.js` | `WEIGHTS`, `DIVERSITY`, `score()`, `compose()`, `arrange()` |
| Feedback records, taste, memory | `extension/preferences.js` | `change()`, `taste()`, `addShown()`, `shownWithin()` |
| Request budget, cooldowns, limit detection | `extension/network.js` | `permit()`, `onLimit()`, `isChallenge()`, `retryAfterMs()` |
| Settings, blocks, quotas, caches, acquisition | `extension/engine.js` | `mix()` filters, then calls `compose()` |
| Page parsing, requests, rendering | `extension/content.js` | `parseRenderer()`, `fill()`, `card()` |
| Per-tab session state, pools shared by tabs | `extension/background.js` | `claim`, `save`, `position`, `reset` |
| Permission for every request | `extension/background.js` | `permit`, `network` |
| Per-account profiles, versioned upgrade | `extension/background.js` | `feedback`, `shown`, `opened`, and the popup's `profiles`, `edit`, `forget`, `delete`, `adopt` |

`topics.js`, `ranking.js`, `preferences.js`, `network.js` and `engine.js` use no DOM, network or storage, and run directly in the tests.

## Phase 1: what changed

- **Selection.** Candidates were shuffled and the first match taken. They are now scored on page position, freshness, interests and new creators. Chance is at most 20% of a score. View counts are not used.
- **Topics.** Every category has at least ten subtopics with three searches each. The least recently used is chosen next.
- **Diversity.** Each video records the search or starting video that found it. Soft limits apply per topic and per creator, including while cards are still arriving. They relax only when nothing else is available.
- **Duplicates.** Near-identical titles never appear in the same feed. Titles with different numbers, such as episodes, are kept.

A video's topic means "found by this search". Videos from subscriptions have no topic, and the code does not guess one.

## Phase 2: what changed

- **Only what the user said is stored.** `taste()` works out topic, creator and title scores from those entries each time. Removing an entry therefore removes its whole effect.
- **Ranking.** Taste adds up to 0.30 to a score or takes away up to 0.60. Videos below `AVOID` are used only after unseen and repeated videos run out.
- **Hard blocks.** Hidden videos, disliked videos, blocked channels and words, and refused topics are removed before ranking, so no fallback can bring them back.
- **Discovery.** Liked topics get at most 35% of searches beside chosen interests, or at most half without them, and rest for three searches after each use. Half of the unexpected searches go to adjacent categories.
- **Similar videos.** One related page per feed may start from a liked video.
- **Memory.** Recommended and opened videos are separate lists with a day, a limit and an expiry. "Watched" is not stored, because Mix Feed has no reliable evidence of it.
- **Accounts.** Each account has its own profile, named by a salted hash. Profiles are never joined automatically. Hidden and blocked lists stay shared, so a block holds everywhere.
- **Upgrade.** Schema version 2 only adds keys. The older list of opened videos still applies and is not copied into any account.

In a simulated month of daily use, liking one topic raised it from 0% to 19% of discovery videos. Discovery covered 44 topics instead of 50, with no extra requests. Remembering recommendations cut repeats from 2.2% to 0%.

## Phase 2b: request policy

- **One gate.** A page asks the background script before every request. The budget and cooldowns therefore hold for all tabs together. New features must use the same gate.
- **Budget.** 10 requests a minute, 30 in ten minutes, 90 an hour. Work nobody asked for may use only half. YouTube publishes no limits, so these are estimates to adjust with experience.
- **Limits.** Status 429, 403 or 503, a redirect, or an "unusual traffic" page of any status starts a cooldown of 5, 15, 30, 60, 120, then 240 minutes, or longer if Retry-After says so. Afterwards one request tests the connection before others may follow. Nothing retries by itself.
- **Order.** A new feed loads the subscription list and one search, then one related page, and then at most one more page per source. Load more uses saved videos first and adds one page at a time.
- **Enough.** Saved videos are enough when they can fill two thirds of a batch. Load more judges this by the batch the mix would really show.

Requests on a local stand-in for YouTube, with default settings. The counts were the same in three runs:

| Journey | 1.7.0 | 1.7.1 |
| --- | ---: | ---: |
| Open the homepage | 5 | 3 |
| Reload, or return from a video | 0 | 0 |
| Open a second tab | 5 | 0 |
| Refresh | 5 | 2 |
| Three times Load more | 4 | 1 |
| Click through five topics quickly | 20 | 2 |
| Open one more topic | 4 | 1–2 |

## Phase 2c: one homepage

- **One feed.** There are no category feeds, temporary feeds or caches for each category. Three pools remain for each account: subscriptions, similar videos and discovery.
- **Interests are input, not places.** They change the next search and the ranking. They never start a load.
- **Fresh feed and Load more share one path** (`extend()` in `fill()`): saved unseen videos first, then one page at a time until two thirds of a batch is ready. Fresh feed keeps the old feed if less than a third is available.
- **No permission, no request.** If the background script does not answer, a tab asks once more, then uses saved videos for 15 seconds before it may ask again. Tabs never decide alone.
- **Loading in advance is off.** The hidden setting `prepareAhead` turns it on for testing. Turn it on by default only after request volume has been checked on live YouTube.
- **Upgrade.** Category feeds were only ever kept in session memory. Schema version 3 removes them there, keeps videos found for the mixed feed, and rewrites no lasting setting.

Requests on the local stand-in, in one run of the same steps:

| Journey | 1.7.1 | 1.8.0 |
| --- | ---: | ---: |
| Open the homepage | 3 | 3 |
| Reload, return from a video, or open a second tab | 0 | 0 |
| Three times Refresh, now Fresh feed | 6 | 1 |
| Then three times Load more | 0 | 3 |
| Total | 9 | 7 |

Refresh used to collect extra pages that Load more then used. Load more now asks for them when they are needed, which takes about a second on the stand-in.

## Phases 3 to 5: plan

- **Presets** write the existing source weights and do not add a second engine.
- **Avatars and sharper thumbnails** use only addresses found in YouTube's own data, with no extra request per card.
- **Language and date filters** keep videos whose values are unknown.

## Risks

| Risk | Handling |
| --- | --- |
| **Account isolation.** The only local account hint is the profile picture. It changes when the picture changes, and is missing for some accounts. | A new picture starts an empty profile, and the user can move the old one. Without a hint, nothing is saved. |
| **Privacy.** Lasting preferences reveal interests. | Local only, viewable and erasable. Opening a video is never treated as liking it. |
| **Request limits.** YouTube blocks a connection that requests too much, and publishes no numbers. | The request policy above. A paused feed stays usable, and YouTube's own homepage is one click away. |
| **YouTube format changes.** Page data is undocumented. | Unknown values are neutral. YouTube's own feed stays available. |
| **Shorts.** They are skipped only because their format is not parsed. | Add an explicit filter and a test in Phase 3. |
| **Language.** Searches are in English, while YouTube may translate titles and dates. | Dates are read in the page language. Language preferences come in Phase 3. |
