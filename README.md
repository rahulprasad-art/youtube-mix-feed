# Mix Feed for YouTube

**Your YouTube homepage, your choice.**

![Firefox](https://img.shields.io/badge/Firefox-140%2B-FF7139?logo=firefoxbrowser&logoColor=white) ![Version](https://img.shields.io/badge/version-1.7.1-blue) ![Status](https://img.shields.io/badge/status-beta-orange)

Mix Feed is a Firefox extension that lets you decide what appears on your YouTube homepage. Instead of relying entirely on YouTube's default recommendations, create a custom mix of subscriptions, related videos and fresh discoveries.

## Features

- **Subscriptions:** Keep up with recent uploads from your favourite creators.
- **Similar videos:** Find related content using subscription videos and, optionally, recent watch history.
- **Discovery:** Explore unfamiliar creators, topics and video formats through rotating search queries.
- **Category feeds:** Open a dedicated feed for topics such as Music, Gaming or Science, or add up to eight of your own.
- **Not for me:** Hide a video, block its channel or block a word in titles, with Undo.
- **Lasting feedback:** Like or dislike videos, favourite channels and refuse topics. Every entry can be reviewed, changed or removed.
- **More like this:** Open a feed built from one video you liked.
- **No reruns:** Skip videos you already opened from Mix Feed, without using YouTube history.
- **Explained picks:** See which video, search or interest led to each pick, and ask "Why this video?" for more.
- **Length filter:** Set a minimum and maximum video length.
- **Custom feed balance:** Adjust the relative weight of each source and choose between 8 and 48 videos per batch.
- **Ranked, varied picks:** Videos are ranked by relevance, freshness, your interests and new creators, then spread across topics and channels. View counts are not used.
- **Fewer repeats:** Skip duplicates, near-identical titles and videos recommended in the last 30 days (adjustable).
- **Shuffle, Refresh and Load more:** Explore additional videos without unnecessarily refetching cached results.
- **Few requests:** Saved videos are reused across navigation and tabs, and a shared budget limits how much is requested from YouTube.
- **Optional homepage replacement:** Hide YouTube's original feed once Mix Feed loads.
- **Light and dark mode:** Match YouTube's appearance.

## Installation

**Requirements:** Desktop Firefox 140 or newer. No API key, additional account or build step is required. A YouTube account is needed for subscription-based recommendations.

Version 1.7.1 is a beta. A permanent installation requires a Mozilla-signed add-on; public listing availability is not yet confirmed.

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

**Shuffle** rearranges saved videos without any request, **Refresh** fetches new ones, and **Load more** adds further videos, using saved ones first. Near the end of the feed, Mix Feed may request one page in advance if the saved videos cannot fill most of another batch.

### When Mix Feed pauses

Too many requests make YouTube show an "unusual traffic" check, so Mix Feed limits itself. All YouTube tabs together send at most 10 requests in a minute, 30 in ten minutes and 90 in an hour. A new feed normally takes about three.

- **Mix Feed is pausing:** its own budget is used up, usually for less than a minute.
- **YouTube is limiting requests:** YouTube refused a request. Mix Feed waits 5 minutes, and longer each time it happens again (15, 30 and 60 minutes, then 2 and 4 hours). After six hours without a limit it starts again at 5 minutes.

During a pause your feed stays, saved videos still work, and nothing is requested until you ask. If YouTube keeps limiting you, open a YouTube search yourself and see whether YouTube asks you to confirm something.

### Teaching Mix Feed what you like

Open a video's **⋮** menu:

| Choice | Effect |
| --- | --- |
| **I like this** | Similar videos, topics and creators appear more often. |
| **Less like this** | Removes the video and lowers similar ones. They appear only when little else is available. |
| **Favourite channel** | Ranks that channel higher, with at most two of its videos per batch when others are available. |
| **Not interested in …** | Never searches for or shows that topic again. Offered on discovery videos, whose topic is known. |
| **Why this video?** | Lists the reasons for the pick. |

Opening a video is never treated as liking it. Review, change or remove entries under **Your preferences** in the popup, or choose **Reset learned preferences**. Likes and dislikes fade over time, halving every six months.

A liked topic gets at most half of the discovery searches, and usually far fewer, so the feed stays varied.

### Several accounts

Preferences and recommendation memory are kept separately for each YouTube account, and for YouTube while signed out. Accounts are told apart by their profile picture only.

- **Changed picture:** Mix Feed treats it as a new account. Open the popup and choose **Use for my account** beside your earlier entry. This is offered only while the new account has no preferences, so two sets are never mixed.
- **Unrecognized account:** Feedback works until the page closes and is not saved.
- **Shared by all accounts:** feed settings, hidden videos, blocked channels and blocked words.

### More like this

Choose **More like this** in a video's **⋮** menu to open a feed of related videos. It gets its own chip beside **All**; choose any other chip to leave it. If one page of related videos is not enough, Mix Feed also looks at videos related to those.

### Skipping opened videos

Videos you open from Mix Feed are left out of later mixes. Up to 2,000 video IDs per account are kept in Firefox for up to a year. Turn this off or clear the list under **Filters and blocked**. Right-clicking and choosing "Open in New Tab" is not detected.

### Hiding what you don't want

Use the **⋮** button on a video to hide it, never show its channel, or block a word or phrase. Blocks apply to every source and category. Manage the lists under **Filters and blocked** in the popup.

- Blocked words match whole words in titles, in any letter case: "art" does not block "party".
- Channels are matched by channel ID when YouTube provides one, and by name otherwise. Blocks made before version 1.7 use the name.
- A length limit also hides livestreams. Videos whose length YouTube does not provide are still shown.
- Up to 500 channels, 100 words and the 1,000 most recently hidden videos are kept. **Reset feed settings** does not clear these lists.

### Categories and interests

- **Category chips** above the feed open a discovery-only feed for one topic. **All** returns to your weighted mix. Music keeps only results that look like songs, so it may show fewer videos.
- **Discovery interests** in the popup steer the Discovery portion of **All**. With none selected, discovery stays broad.
- **Custom categories** are added in the popup. Their names are sent to YouTube as search terms, so avoid sensitive personal information.
- **Unexpected discovery searches** sets how often to look beyond your interests and liked topics (20% by default). About half of these stay close to what you like.

## Privacy

Mix Feed is disabled by default, and watch-history access is separately opt-in.

- No developer-operated servers, analytics or third-party tracking.
- Preferences, feedback, block lists and the IDs of videos recommended by or opened from Mix Feed are stored locally in Firefox.
- Accounts are told apart by a one-way hash of the profile picture address, mixed with a random value kept only in your Firefox. Email addresses, account names and sign-in tokens are never read.
- Found videos are kept in memory only and shared between tabs of the same account: subscription and watch-history lists for 30 minutes, search and related results for up to six hours. Without watch history, older ones may be used for up to 12 hours, for example during a pause. They are erased when Firefox closes, when Mix Feed is turned off, or when the watch-history setting changes.
- The time and number of recent YouTube limits are saved so that a pause survives a restart.
- When enabled, the extension makes additional requests directly to YouTube using your existing browser session, including cookies normally sent to YouTube. These requests may influence YouTube's own recommendations.

See the [full privacy notice](extension/privacy.html) for details on data usage, retention and user controls.

## Development

The extension uses Firefox Manifest V3, plain JavaScript, HTML and CSS. There are no runtime dependencies or compilation steps.

```text
youtube-mix-feed/
├── extension/
│   ├── manifest.json    # Firefox extension configuration
│   ├── background.js    # Session state, shared saved videos, request permission, profiles
│   ├── content.js       # YouTube integration and feed rendering
│   ├── engine.js        # Settings, filters, acquisition and cache helpers
│   ├── network.js       # Request budget, cooldowns and limit detection
│   ├── ranking.js       # Scoring, diversity and ordering
│   ├── topics.js        # Topic catalogue and search rotation
│   ├── preferences.js   # Feedback, taste and recommendation memory
│   ├── popup.html       # Settings interface
│   ├── popup.js         # Settings logic
│   ├── popup-preferences.js # "Your preferences" section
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
- Accounts are recognized only by profile picture. Two accounts with the same picture share preferences.
- "Not interested" covers topics Mix Feed searched for. It cannot know the topic of subscription or similar videos, so it only lowers those whose title names the topic.
- YouTube may still limit requests, for example after heavy use by other programs or people on the same connection. See [When Mix Feed pauses](#when-mix-feed-pauses).
- Firefox is the only supported browser at present.

## Feedback and contributions

Found a bug or have an idea? [Open an issue](https://github.com/rahulprasad-art/youtube-mix-feed/issues) with your Firefox version, extension version and steps to reproduce. Do not include account credentials, cookies or private viewing history.

For changes between versions, see the [changelog](CHANGELOG.md).

---

Mix Feed for YouTube is an independent project and is not affiliated with, endorsed by or sponsored by YouTube or Google.
