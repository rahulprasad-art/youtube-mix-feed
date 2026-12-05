# Mix Feed for YouTube

**Your YouTube homepage, your choice.**

![Firefox](https://img.shields.io/badge/Firefox-140%2B-FF7139?logo=firefoxbrowser&logoColor=white) ![Version](https://img.shields.io/badge/version-1.2.0-blue) ![Status](https://img.shields.io/badge/status-beta-orange)

Mix Feed is a Firefox extension that lets you decide what appears on your YouTube homepage. Instead of relying entirely on YouTube's default recommendations, create a custom mix of subscriptions, related videos and fresh discoveries.

## Features

- **Subscriptions:** Keep up with recent uploads from your favourite creators.
- **Similar videos:** Find related content using subscription videos and, optionally, recent watch history.
- **Discovery:** Explore unfamiliar creators, topics and video formats through rotating search queries.
- **Custom feed balance:** Adjust the relative weight of each source and choose between 8 and 48 videos per batch.
- **Fewer repeats:** Deduplicate videos and prioritise fresh recommendations and creator diversity.
- **Shuffle, Refresh and Load more:** Explore additional videos without unnecessarily refetching cached results.
- **Session caching:** Retain recommendations across navigation within the same tab.
- **Optional homepage replacement:** Hide YouTube's original feed once Mix Feed loads.
- **Light and dark mode:** Match YouTube's appearance.

## Installation

**Requirements:** Desktop Firefox 140 or newer. No API key, additional account or build step is required. A YouTube account is needed for subscription-based recommendations.

Version 1.2.0 is a beta. A permanent installation requires a Mozilla-signed add-on; public listing availability is not yet confirmed.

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

**Shuffle** rearranges available candidates, **Refresh** fetches new candidates subject to a cooldown, and **Load more** appends additional recommendations when available.

## Privacy

Mix Feed is disabled by default, and watch-history access is separately opt-in.

- No developer-operated servers, analytics or third-party tracking.
- Preferences are stored locally in Firefox.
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
│   ├── engine.js        # Selection, parsing and cache helpers
│   ├── popup.html       # Settings interface
│   ├── popup.js         # Settings logic
│   ├── popup.css        # Settings styles
│   ├── styles.css       # Feed styles
│   ├── privacy.html     # Privacy notice
│   └── icon-*.png       # Extension icons
├── tests/               # Regression tests and manifest validation
├── .github/workflows/   # Continuous integration
├── CHANGELOG.md
└── README.md
```

### Run checks

Use Node.js 22 (matching CI). From the repository root:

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
