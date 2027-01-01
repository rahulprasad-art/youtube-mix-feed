# Recommendation upgrade plan

Goal: a YouTube homepage with relevant, varied and personal picks that needs no setup. Relevance, variety and control come before watch time.

Each phase is finished and checked before the next one starts.

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Ranking, subtopics, diversity, duplicate prevention | Done in 1.6.0 |
| 2 | Lasting feedback, topic and creator preferences, recommendation memory, adjacent discovery | Next |
| 3 | Presets, navigation, Fresh feed, cards, homepage filters | Planned |
| 4 | Popup redesign, preference and category management, onboarding | Planned |
| 5 | Profiling, Firefox compatibility, accessibility, privacy review | Planned |

## How the code is divided

| Concern | Where | Notes |
| --- | --- | --- |
| Topic catalogue, search planning | `extension/topics.js` | `planSearch()` rotates categories, subtopics and searches |
| Scoring, diversity, ordering | `extension/ranking.js` | `WEIGHTS`, `DIVERSITY`, `score()`, `compose()`, `arrange()` |
| Settings, blocks, quotas, caches, acquisition | `extension/engine.js` | `mix()` filters, then calls `compose()` |
| Page parsing, requests, rendering | `extension/content.js` | `parseRenderer()`, `fill()`, `card()` |
| Per-tab session state, opened videos | `extension/background.js` | `claim`, `save`, `position`, `reset`, `opened` |

`topics.js`, `ranking.js` and `engine.js` use no DOM, network or storage, and run directly in the tests.

## Phase 1: what changed

- **Selection.** Candidates were shuffled and the first match taken. They are now scored on page position, freshness, interests and new creators. Chance is at most 20% of a score. View counts are not used.
- **Topics.** Every category has at least ten subtopics with three searches each. The least recently used is chosen next.
- **Diversity.** Each video records the search or starting video that found it. Soft limits apply per topic and per creator, including while cards are still arriving. They relax only when nothing else is available.
- **Duplicates.** Near-identical titles never appear in the same feed. Titles with different numbers, such as episodes, are kept.

A video's topic means "found by this search". Videos from subscriptions have no topic, and the code does not guess one.

## Phase 2: plan

1. Add a schema version and a pure `migrate()` in `engine.js`, run by `background.js`. Keep every existing key and consent choice.
2. Add `extension/preferences.js`: liked and disliked videos, creators and topics, each with Undo and a single reset.
3. Add feedback signals to `WEIGHTS`. Apply topic blocks in `allowFilter()`, so fallbacks cannot bring them back.
4. Match channels by ID when known, and by name otherwise. `channelId` is already collected.
5. Keep recommended, opened, watched, hidden and liked as separate records, with limits and expiry.
6. Add adjacent categories and an exploration level to `planSearch()`.

## Phases 3 to 5: plan

- **Presets** write the existing source weights and do not add a second engine.
- **Fresh feed** merges the `shuffle` and `refresh` modes of `fill()`: unseen cached videos first, then new requests within the cooldown.
- **Avatars and sharper thumbnails** use only addresses found in YouTube's own data, with no extra request per card.
- **Language and date filters** keep videos whose values are unknown.

## Risks

| Risk | Handling |
| --- | --- |
| **Account isolation.** Hidden, blocked and opened lists are shared by all YouTube accounts in the Firefox profile. Lasting memory would mix people. | Decide before Phase 2. The only local account hint is a hash of the profile picture, which changes when the picture changes and is missing for some accounts. |
| **Privacy.** Lasting preferences reveal interests. | Local only, viewable and erasable. Opening a video is never treated as liking it. |
| **Request volume.** More topics need more searches at first. | At most four pages at a time and four per source. Unused videos supply later batches. |
| **YouTube format changes.** Page data is undocumented. | Unknown values are neutral. YouTube's own feed stays available. |
| **Shorts.** They are skipped only because their format is not parsed. | Add an explicit filter and a test in Phase 3. |
| **Language.** Searches are in English, while YouTube may translate titles and dates. | Dates are read in the page language. Language preferences come in Phase 3. |
