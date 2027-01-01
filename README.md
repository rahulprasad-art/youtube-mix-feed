# Mix Feed for YouTube

**Your YouTube homepage, your choice.**

![Firefox](https://img.shields.io/badge/Firefox-140%2B-FF7139?logo=firefoxbrowser&logoColor=white) ![Version](https://img.shields.io/badge/version-1.8.0-blue) ![Status](https://img.shields.io/badge/status-beta-orange)

Mix Feed is a Firefox extension that lets you decide what appears on your YouTube homepage. Instead of relying entirely on YouTube's default recommendations, create a custom mix of subscriptions, related videos and fresh discoveries.

## Features

- **Subscriptions:** Keep up with recent uploads from your favourite creators.
- **Similar videos:** Find related content using subscription videos and, optionally, recent watch history.
- **Discovery:** Explore unfamiliar creators, topics and video formats through rotating search queries.
- **One feed:** Everything appears on a single homepage. Choose interests such as Music, Gaming or Science, or add up to eight of your own, and Discovery searches for them.
- **Not for me:** Hide a video, block its channel or block a word in titles, with Undo.
- **Lasting feedback:** Ask for more or less like a video, mark favourite channels and refuse topics. Every entry can be reviewed, changed or removed.
- **No reruns:** Skip videos you already opened from Mix Feed, without using YouTube history.
- **Explained picks:** See which video, search or interest led to each pick, and ask "Why this video?" for more.
- **Length filter:** Set a minimum and maximum video length.
- **Custom feed balance:** Adjust the relative weight of each source and choose between 8 and 48 videos per batch.
- **Ranked, varied picks:** Videos are ranked by relevance, freshness, your interests and new creators, then spread across topics and channels. View counts are not used.
- **Fewer repeats:** Skip duplicates, near-identical titles and videos recommended in the last 30 days (adjustable).
- **Fresh feed and Load more:** See videos you have not been shown, using saved ones before requesting more.
- **Few requests:** Saved videos are reused across navigation and tabs, and a shared budget limits how much is requested from YouTube.
- **Optional homepage replacement:** Hide YouTube's original feed once Mix Feed loads.
- **Light and dark mode:** Match YouTube's appearance.

## Installation

**Requirements:** Desktop Firefox 140 or newer. No API key, additional account or build step is required. A YouTube account is needed for subscription-based recommendations.

Version 1.8.0 is a beta. A permanent installation requires a Mozilla-signed add-on; public listing availability is not yet confirmed.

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

**Fresh feed** replaces the feed with videos you have not seen, and **Load more** adds to it. Both use saved videos first. YouTube is asked for another page only when those cannot fill most of a batch, or when you chose interests that no saved video matches. Nothing is requested in advance.

### When Mix Feed pauses

Too many requests make YouTube show an "unusual traffic" check, so Mix Feed limits itself. All YouTube tabs together send at most 10 requests in a minute, 30 in ten minutes and 90 in an hour. A new feed normally takes about three.

- **Mix Feed is pausing:** its own budget is used up, usually for less than a minute.
- **YouTube is limiting requests:** YouTube refused a request. Mix Feed waits 5 minutes, and longer each time it happens again (15, 30 and 60 minutes, then 2 and 4 hours). After six hours without a limit it starts again at 5 minutes.

During a pause your feed stays, saved videos still work, and nothing is requested until you ask. If YouTube keeps limiting you, open a YouTube search yourself and see whether YouTube asks you to confirm something.

### Teaching Mix Feed what you like

Open a video's **⋮** menu:

| Choice | Effect |
| --- | --- |
| **More like this** | Similar videos, topics and creators appear more often. The next page of related videos starts from this one. Your feed stays as it is. |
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

### Skipping opened videos

Videos you open from Mix Feed are left out of later mixes. Up to 2,000 video IDs per account are kept in Firefox for up to a year. Turn this off or clear the list under **Filters and blocked**. Right-clicking and choosing "Open in New Tab" is not detected.

### Hiding what you don't want

Use the **⋮** button on a video to hide it, never show its channel, or block a word or phrase. Blocks apply to every source. Manage the lists under **Filters and blocked** in the popup.

- Blocked words match whole words in titles, in any letter case: "art" does not block "party".
- Channels are matched by channel ID when YouTube provides one, and by name otherwise. Blocks made before version 1.7 use the name.
- A length limit also hides livestreams. Videos whose length YouTube does not provide are still shown.
- Up to 500 channels, 100 words and the 1,000 most recently hidden videos are kept. **Reset feed settings** does not clear these lists.

### Interests

Choose interests under **Discovery interests** in the popup. They steer the Discovery part of your feed, and changing them requests nothing until you choose **Fresh feed** or **Load more**.

- With none selected, discovery stays broad.
- **Your own interests** are sent to YouTube as search terms, so avoid sensitive personal information.
- Music keeps only results that look like songs, so it may add fewer videos.
- **Unexpected discovery searches** sets how often to look beyond your interests and liked topics (20% by default). About half of these stay close to what you like.
- Topics you refused are never searched. If every topic of an interest is refused, another interest is used. If nothing is left, Discovery stays empty and Mix Feed tells you why.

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
├── .vscode/             # Firefox debugging and recommended extensions
├── eslint.config.js     # Linting rules
├── package.json         # Development commands
├── CHANGELOG.md
└── README.md
```

### Set up

Install [Node.js](https://nodejs.org/) 24 or newer, then the development tools. They are not part of the extension.

```bash
npm ci
```

| Command | What it does |
| --- | --- |
| `npm run check` | Runs every check below |
| `npm run lint` | ESLint |
| `npm run format:check` | Prettier, for new files only |
| `npm test` | Regression tests |
| `npm run validate` | Checks that files named in the manifest exist |
| `npm run lint:firefox` | Mozilla's add-on linter |
| `npm start` | Opens YouTube in a separate, temporary Firefox profile with the extension, and reloads it when files change |
| `npm run build` | Packages the extension into `web-ext-artifacts/` |

Files that existed before Prettier was added are listed in `.prettierignore`, so they keep their layout.

### Debug in VS Code

Install the recommended extensions when VS Code offers them. Then open **Run and Debug**, choose **Debug Mix Feed in Firefox** and press F5. Breakpoints work in all files under `extension/`.

GitHub Actions runs the same checks on pushes and pull requests. The tests use recorded responses and never contact YouTube, so they do not replace manual testing in Firefox against live YouTube.

## Known limitations

- Discovery uses YouTube search results rather than uniformly sampling all YouTube videos.
- YouTube's internal page formats may change and break parsing.
- Subscription-only feeds end when every recent upload has been shown, until new ones appear.
- Accounts are recognized only by profile picture. Two accounts with the same picture share preferences.
- "Not interested" covers topics Mix Feed searched for. It cannot know the topic of subscription or similar videos, so it only lowers those whose title names the topic.
- YouTube may still limit requests, for example after heavy use by other programs or people on the same connection. See [When Mix Feed pauses](#when-mix-feed-pauses).
- Firefox is the only supported browser at present.

## Feedback and contributions

Found a bug or have an idea? [Open an issue](https://github.com/rahulprasad-art/youtube-mix-feed/issues) with your Firefox version, extension version and steps to reproduce. Do not include account credentials, cookies or private viewing history.

For changes between versions, see the [changelog](CHANGELOG.md).

---

Mix Feed for YouTube is an independent project and is not affiliated with, endorsed by or sponsored by YouTube or Google.
