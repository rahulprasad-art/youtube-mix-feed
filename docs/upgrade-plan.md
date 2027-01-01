# Recommendation upgrade plan

Goal: a YouTube homepage with relevant, varied and personal picks that needs no setup. Relevance, variety and control come before watch time.

Each phase is finished and checked before the next one starts.

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Ranking, subtopics, diversity, duplicate prevention | Done in 1.6.0 |
| 2 | Lasting feedback, topic and creator preferences, recommendation memory, adjacent discovery | Done in 1.7.0 |
| 3 | Presets, navigation, Fresh feed, cards, homepage filters | Next |
| 4 | Popup redesign, preference and category management, onboarding | Planned |
| 5 | Profiling, Firefox compatibility, accessibility, privacy review | Planned |

## How the code is divided

| Concern | Where | Notes |
| --- | --- | --- |
| Topic catalogue, search planning | `extension/topics.js` | `planSearch()` rotates categories, subtopics and searches |
| Scoring, diversity, ordering | `extension/ranking.js` | `WEIGHTS`, `DIVERSITY`, `score()`, `compose()`, `arrange()` |
| Feedback records, taste, memory | `extension/preferences.js` | `change()`, `taste()`, `addShown()`, `shownWithin()` |
| Settings, blocks, quotas, caches, acquisition | `extension/engine.js` | `mix()` filters, then calls `compose()` |
| Page parsing, requests, rendering | `extension/content.js` | `parseRenderer()`, `fill()`, `card()` |
| Per-tab session state | `extension/background.js` | `claim`, `save`, `position`, `reset` |
| Per-account profiles, upgrade step | `extension/background.js` | `feedback`, `shown`, `opened`, and the popup's `profiles`, `edit`, `forget`, `delete`, `adopt` |

`topics.js`, `ranking.js`, `preferences.js` and `engine.js` use no DOM, network or storage, and run directly in the tests.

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

## Phases 3 to 5: plan

- **Presets** write the existing source weights and do not add a second engine.
- **Fresh feed** merges the `shuffle` and `refresh` modes of `fill()`: unseen cached videos first, then new requests within the cooldown.
- **Avatars and sharper thumbnails** use only addresses found in YouTube's own data, with no extra request per card.
- **Language and date filters** keep videos whose values are unknown.

## Risks

| Risk | Handling |
| --- | --- |
| **Account isolation.** The only local account hint is the profile picture. It changes when the picture changes, and is missing for some accounts. | A new picture starts an empty profile, and the user can move the old one. Without a hint, nothing is saved. |
| **Privacy.** Lasting preferences reveal interests. | Local only, viewable and erasable. Opening a video is never treated as liking it. |
| **Request volume.** More topics need more searches at first. | At most four pages at a time and four per source. Unused videos supply later batches. |
| **YouTube format changes.** Page data is undocumented. | Unknown values are neutral. YouTube's own feed stays available. |
| **Shorts.** They are skipped only because their format is not parsed. | Add an explicit filter and a test in Phase 3. |
| **Language.** Searches are in English, while YouTube may translate titles and dates. | Dates are read in the page language. Language preferences come in Phase 3. |
