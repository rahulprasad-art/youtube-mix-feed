# Mix Feed for YouTube

**Your YouTube homepage, your choice.**

![Firefox](https://img.shields.io/badge/Firefox-140%2B-FF7139?logo=firefoxbrowser&logoColor=white) ![Version](https://img.shields.io/badge/version-1.6.0-blue) ![Status](https://img.shields.io/badge/status-beta-orange)

Mix Feed is a Firefox extension that lets you decide what appears on your YouTube homepage. Instead of relying entirely on YouTube's default recommendations, create a custom mix of subscriptions, related videos and fresh discoveries.

## Features

- **Subscriptions:** Keep up with recent uploads from your favourite creators.
- **Similar videos:** Find related content using subscription videos and, optionally, recent watch history.
- **Discovery:** Explore unfamiliar creators, topics and video formats through rotating search queries.
- **Category feeds:** Open a dedicated feed for topics such as Music, Gaming or Science, or add up to eight of your own.
- **Not for me:** Hide a video, block its channel or block a word in titles, with Undo.
- **More like this:** Open a feed built from one video you liked.
- **No reruns:** Skip videos you already opened from Mix Feed, without using YouTube history.
- **Explained picks:** See which video, search or interest led to each similar or discovery pick.
- **Length filter:** Set a minimum and maximum video length.
- **Custom feed balance:** Adjust the relative weight of each source and choose between 8 and 48 videos per batch.
- **Ranked, varied picks:** Videos are ranked by relevance, freshness, your interests and new creators, then spread across topics and channels. View counts are not used.
- **Fewer repeats:** Skip duplicates, near-identical titles and videos shown recently.
- **Shuffle, Refresh and Load more:** Explore additional videos without unnecessarily refetching cached results.
- **Session caching:** Retain recommendations across navigation within the same tab.
- **Optional homepage replacement:** Hide YouTube's original feed once Mix Feed loads.
- **Light and dark mode:** Match YouTube's appearance.

## Installation

**Requirements:** Desktop Firefox 140 or newer. No API key, additional account or build step is required. A YouTube account is needed for subscription-based recommendations.

Version 1.6.0 is a beta. A permanent installation requires a Mozilla-signed add-on; public listing availability is not yet confirmed.

### Install from source (temporary)

1. Clone this repository:

   ```bash
   git clone https://github.com/rahulprasad-art/youtube-mix-feed.git
   cd youtube-mix-feed
   ```

2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and select `extension/manifest.json`.
4. Open [YouTube](https://www.youtube.com/) and enable Mix Feed from the extension popup.

Temporary installations are removed when Firefox restarts. During development, click **Reload** in `about:debugging` after changing extension files, then reload YouTube.

## Usage

Open the extension popup and enable Mix Feed. Adjust the three source sliders to suit your interests.

| Source | Default weight | Target videos (24 per batch) |
| --- | ---: | ---: |
| Subscriptions | 40 | 10 |
| Similar videos | 35 | 8 |
| Discovery | 25 | 6 |

Weights are relative and do not have to add up to 100. Actual proportions depend on available unique videos.

**Shuffle** rearranges available candidates, **Refresh** fetches new candidates subject to a cooldown, and **Load more** appends additional recommendations when available. Mix Feed prepares the next batch as you near the end of the feed, so some videos may be requested that you never see.

### More like this

Choose **More like this** in a video's **⋮** menu to open a feed of related videos. It gets its own chip beside **All**; choose any other chip to leave it. If one page of related videos is not enough, Mix Feed also looks at videos related to those.

### Skipping opened videos

Videos you open from Mix Feed are left out of later mixes. Up to 2,000 video IDs are kept in Firefox. Turn this off or clear the list under **Filters and blocked**. Right-clicking and choosing "Open in New Tab" is not detected.

### Hiding what you don't want

Use the **⋮** button on a video to hide it, never show its channel, or block a word or phrase. Blocks apply to every source and category. Manage the lists under **Filters and blocked** in the popup.

- Blocked words match whole words in titles, in any letter case: "art" does not block "party".
- Channels are matched by name, so a renamed channel needs blocking again, and channels with the same name are blocked together.
- A length limit also hides livestreams. Videos whose length YouTube does not provide are still shown.
- Up to 500 channels, 100 words and the 1,000 most recently hidden videos are kept. **Reset feed settings** does not clear these lists.

### Categories and interests

- **Category chips** above the feed open a discovery-only feed for one topic. **All** returns to your weighted mix. Music keeps only results that look like songs, so it may show fewer videos.
- **Discovery interests** in the popup steer the Discovery portion of **All**. With none selected, discovery stays broad.
- **Custom categories** are added in the popup. Their names are sent to YouTube as search terms, so avoid sensitive personal information.
- **Unexpected discovery searches** sets the approximate chance of a broad search instead of one of your interests (20% by default).

## Privacy

Mix Feed is disabled by default, and watch-history access is separately opt-in.

- No developer-operated servers, analytics or third-party tracking.
- Preferences, including blocked channels, blocked words, hidden videos and the IDs of videos opened from Mix Feed, are stored locally in Firefox.
- Candidate metadata and recent video IDs are kept in memory-only, per-tab session storage. Nonempty cached pools are reusable for 10 minutes; recent recommendation IDs are retained for reuse avoidance for up to one hour. Expired entries are pruned on access or save.
- When enabled, the extension makes additional requests directly to YouTube using your existing browser session, including cookies normally sent to YouTube. These requests may influence YouTube's own recommendations.

See the [full privacy notice](extension/privacy.html) for details on data usage, retention and user controls.

## Development

The extension uses Firefox Manifest V3, plain JavaScript, HTML and CSS. There are no runtime dependencies or compilation steps.

```text
youtube-mix-feed/
├── extension/
│   ├── manifest.json    # Firefox extension configuration
│   ├── background.js    # Per-tab session state
│   ├── content.js       # YouTube integration and feed rendering
│   ├── engine.js        # Settings, filters, acquisition and cache helpers
│   ├── ranking.js       # Scoring, diversity and ordering
│   ├── topics.js        # Topic catalogue and search rotation
│   ├── popup.html       # Settings interface
│   ├── popup.js         # Settings logic
│   ├── popup.css        # Settings styles
│   ├── styles.css       # Feed styles
│   ├── privacy.html     # Privacy notice
│   └── icon-*.png       # Extension icons
├── docs/                # Upgrade plan and architecture
├── tests/               # Regression tests and manifest validation
├── .github/workflows/   # Continuous integration
├── CHANGELOG.md
└── README.md
```

### Run checks

Use Node.js 24 (matching CI). From the repository root:

```bash
node --test tests/*.test.js
node tests/validate-manifest.js
```

Optional Firefox extension linting (requires `web-ext`, available through npm):

```bash
npx web-ext lint --source-dir extension
```

GitHub Actions runs JavaScript syntax checks, regression tests and manifest reference validation on pushes and pull requests. These checks do not replace manual testing in Firefox against live YouTube.

## Known limitations

- Discovery uses YouTube search results rather than uniformly sampling all YouTube videos.
- YouTube's internal page formats may change and break parsing.
- Subscription-only feeds are finite until refreshed.
- Session caches are isolated by tab, not automatically by YouTube account. Turn Mix Feed off and back on after switching accounts within a tab.
- Firefox is the only supported browser at present.

## Feedback and contributions

Found a bug or have an idea? [Open an issue](https://github.com/rahulprasad-art/youtube-mix-feed/issues) with your Firefox version, extension version and steps to reproduce. Do not include account credentials, cookies or private viewing history.

For changes between versions, see the [changelog](CHANGELOG.md).

---

Mix Feed for YouTube is an independent project and is not affiliated with, endorsed by or sponsored by YouTube or Google.
