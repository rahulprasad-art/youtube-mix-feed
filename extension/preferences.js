/* Lasting preferences and recommendation memory for one YouTube account.
 * Pure functions: no DOM, no network, no storage.
 *
 * Only what the user said is stored. What Mix Feed "learned" is worked out from
 * those entries each time, so removing an entry removes all of its influence.
 * Opening a video is remembered only to avoid repeats; it never counts as liking. */
(() => {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const T = node ? require('./topics.js') : globalThis.MixFeedTopics, R = node ? require('./ranking.js') : globalThis.MixFeedRanking;
  const DAY = 86400000;
  const LIMITS = Object.freeze({ratings: 400, favourites: 200, topics: 200, shown: 3000, opened: 2000});
  const RETENTION_DAYS = Object.freeze({shown: 180, opened: 365});
  const today = now => Math.floor(now / DAY);

  // --- Records ------------------------------------------------------------
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
  const channelId = id => typeof id === 'string' && /^UC[A-Za-z0-9_-]{22}$/.test(id) ? id : '';
  const fold = v => String(v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const line = (v, max) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';
  const time = (v, now) => Number.isFinite(v) && v > 0 && v <= now ? v : now;
  // Only topics that came from a search. "seed:" labels name a video, not a subject.
  const realTopic = topic => typeof topic === 'string' && topic.length <= 120 && T.categoryOf(topic) ? topic : '';
  const list = raw => Array.isArray(raw) ? raw : [];

  function cleanRating(raw, now) {
    if (!validId(raw?.id) || raw.value !== 1 && raw.value !== -1) return null;
    const out = {id: raw.id, value: raw.value, title: line(raw.title, 120), channel: line(raw.channel, 200), at: time(raw.at, now)};
    const id = channelId(raw.channelId), topic = realTopic(raw.topic);
    if (id) out.channelId = id;
    if (topic) out.topic = topic;
    return out;
  }
  // The newest entry for each key wins, and the oldest are dropped at the limit.
  function unique(items, key, max) {
    const map = new Map();
    for (const x of items) if (x) { const k = key(x); map.delete(k); map.set(k, x); }
    return [...map.values()].slice(-max);
  }
  const creatorKey = x => channelId(x.channelId) || 'name:' + fold(x.channel);
  function cleanPrefs(raw, now = Date.now()) {
    return {
      ratings: unique(list(raw?.ratings).map(x => cleanRating(x, now)), x => x.id, LIMITS.ratings),
      favourites: unique(list(raw?.favourites).map(x => {
        const channel = line(x?.channel, 200), id = channelId(x?.channelId);
        return channel ? {channel, ...(id ? {channelId: id} : {}), at: time(x.at, now)} : null;
      }), creatorKey, LIMITS.favourites),
      // value: 1 more, -1 less, 0 never
      topics: unique(list(raw?.topics).map(x => realTopic(x?.topic) && [1, -1, 0].includes(x.value) ? {topic: x.topic, value: x.value, at: time(x.at, now)} : null), x => x.topic, LIMITS.topics),
    };
  }
  const isEmpty = prefs => !prefs.ratings.length && !prefs.favourites.length && !prefs.topics.length;

  /* One change at a time. Each returns new, cleaned preferences.
   *   {kind:'rate', value:1|-1|null, item}        null removes the rating
   *   {kind:'favourite', value:true|false, item}
   *   {kind:'topic', value:1|-1|0|null, topic}     null forgets the setting
   *   {kind:'forgetTopic', topic}                  also removes ratings that taught it
   *   {kind:'reset'} */
  function change(prefs, op, now = Date.now()) {
    const p = cleanPrefs(prefs, now), item = op?.item || {};
    if (op?.kind === 'reset') return cleanPrefs({}, now);
    if (op?.kind === 'rate' && validId(item.id)) {
      p.ratings = p.ratings.filter(x => x.id !== item.id);
      if (op.value === 1 || op.value === -1) p.ratings.push({...item, value: op.value, at: op.at ?? now});
    } else if (op?.kind === 'favourite' && line(item.channel, 200)) {
      p.favourites = p.favourites.filter(x => !sameCreator(x, item));
      if (op.value === true) p.favourites.push({channel: item.channel, channelId: item.channelId, at: op.at ?? now});
    } else if ((op?.kind === 'topic' || op?.kind === 'forgetTopic') && realTopic(op.topic)) {
      p.topics = p.topics.filter(x => x.topic !== op.topic);
      if (op.kind === 'topic' && [1, -1, 0].includes(op.value)) p.topics.push({topic: op.topic, value: op.value, at: op.at ?? now});
      if (op.kind === 'forgetTopic') p.ratings = p.ratings.map(x => x.topic === op.topic ? {...x, topic: ''} : x);
    }
    return cleanPrefs(p, now);
  }
  // Channel IDs decide when both are known. Otherwise names are compared.
  function sameCreator(a, b) {
    const x = channelId(a.channelId), y = channelId(b.channelId);
    return x && y ? x === y : !!fold(a.channel) && fold(a.channel) === fold(b.channel);
  }
  const ratingOf = (prefs, id) => prefs.ratings.find(x => x.id === id) || null;
  const isFavourite = (prefs, v) => prefs.favourites.some(x => sameCreator(x, v));
  const topicSetting = (prefs, topic) => prefs.topics.find(x => x.topic === topic) || null;
  const topicLabel = topic => String(topic).slice(String(topic).lastIndexOf('/') + 1);

  // --- Taste --------------------------------------------------------------
  // Old opinions fade. A single rating matters, and more of them add less and less.
  const HALF_LIFE = 180;
  const squash = n => n / (1 + Math.abs(n));
  const PART = Object.freeze({creator: 0.8, dislikedCreator: 0.6, topic: 0.6, title: 0.8});
  // Below this, a video is used only when nothing else is left.
  const AVOID = -0.35;
  // One like among many in a category says little about the whole category.
  const CATEGORY_SHARE = 0.3;

  /* Everything ranking and search planning need, from -1 (avoid) to 1 (wanted). */
  function taste(raw, now = Date.now()) {
    const prefs = cleanPrefs(raw, now), fade = at => 2 ** (-Math.max(0, now - at) / DAY / HALF_LIFE);
    const creators = new Map(), names = new Map(), topics = new Map(), categories = new Map(), words = new Map();
    const add = (map, key, n) => { if (key) map.set(key, (map.get(key) || 0) + n); };
    const rated = prefs.ratings.map(x => ({...x, weight: x.value * fade(x.at), tokens: R.titleTokens(x.title)}));
    rated.forEach((x, i) => {
      if (x.channelId) add(creators, x.channelId, x.weight);
      add(names, fold(x.channel), x.weight);
      if (x.topic) { add(topics, x.topic, x.weight); add(categories, T.categoryOf(x.topic), x.weight * CATEGORY_SHARE); }
      for (const t of x.tokens) { if (!words.has(t)) words.set(t, []); words.get(t).push(i); }
    });
    const setting = new Map(prefs.topics.map(x => [x.topic, x.value]));
    const blockedTopics = new Set(prefs.topics.filter(x => x.value === 0).map(x => x.topic));
    // A topic the user never wants also lowers videos whose title names it.
    const unwanted = [...blockedTopics].map(t => R.titleTokens(topicLabel(t))).filter(x => x.size);

    function topicScore(topic) {
      if (!realTopic(topic)) return 0;
      if (setting.has(topic)) return setting.get(topic) || -1;
      return squash((topics.get(topic) || 0) + (categories.get(T.categoryOf(topic)) || 0));
    }
    function creatorScore(v) {
      if (isFavourite(prefs, v)) return 1;
      const id = channelId(v.channelId);
      return squash((id && creators.has(id) ? creators.get(id) : names.get(fold(v.channel))) || 0);
    }
    // How close the title is to liked and disliked ones (cosine similarity).
    function titleMatch(v) {
      const tokens = R.titleTokens(v.title), shared = new Map();
      let liked = null, disliked = null;
      for (const t of tokens) for (const i of words.get(t) || []) shared.set(i, (shared.get(i) || 0) + 1);
      for (const [i, n] of shared) {
        // One common word is a coincidence unless the titles are very short.
        if (n < 2 && Math.min(tokens.size, rated[i].tokens.size) > 2) continue;
        const near = n / Math.sqrt(tokens.size * rated[i].tokens.size) * Math.abs(rated[i].weight);
        if (rated[i].weight > 0) { if (near > (liked?.near || 0)) liked = {near, item: rated[i]}; } else if (near > (disliked?.near || 0)) disliked = {near, item: rated[i]};
      }
      const named = unwanted.some(words => [...words].every(t => tokens.has(t)));
      return {value: (liked?.near || 0) - Math.max(disliked?.near || 0, named ? 1 : 0), liked, disliked};
    }
    const cache = new WeakMap();
    function score(v) {
      let value = cache.get(v);
      if (value === undefined) {
        const creator = empty ? 0 : creatorScore(v);
        value = empty ? 0 : Math.max(-1, Math.min(1, (creator < 0 ? PART.dislikedCreator : PART.creator) * creator + PART.topic * topicScore(v.topic) + PART.title * titleMatch(v).value));
        cache.set(v, value);
      }
      return value;
    }
    const empty = isEmpty(prefs), ids = new Set(prefs.ratings.filter(x => x.value < 0).map(x => x.id));
    // "Less like this" always removes that video itself.
    const blocked = v => ids.has(v.id) || blockedTopics.has(v.topic);
    // Plain reasons for "Why this video?", strongest first.
    function reasons(v) {
      const out = [], t = topicScore(v.topic), {liked} = titleMatch(v);
      if (isFavourite(prefs, v)) out.push('You marked ' + v.channel + ' as a favourite.');
      else if (creatorScore(v) > 0) out.push('You liked other videos from ' + v.channel + '.');
      if (setting.get(v.topic) === 1) out.push('You asked for more ' + topicLabel(v.topic) + '.');
      else if (t > 0) out.push('You liked other videos about ' + topicLabel(v.topic) + '.');
      if (liked && liked.item.id !== v.id && liked.near >= 0.3) out.push('The title is similar to “' + liked.item.title + '”, which you liked.');
      if (score(v) < 0) out.push('It matches something you wanted less of, but few other videos were available.');
      return out;
    }
    // Topics the user leans towards or away from, for search planning and the popup.
    const scored = [...new Set([...setting.keys(), ...topics.keys()])].map(topic => ({topic, score: topicScore(topic), set: setting.has(topic) ? setting.get(topic) : null}));
    return {empty, score, blocked, reasons, topicScore, blockedTopics, topics: scored,
      avoid: v => score(v) < AVOID,
      // Starting points for related videos: liked videos, most recent first.
      seeds: prefs.ratings.filter(x => x.value > 0).map(x => ({id: x.id, title: x.title, channel: x.channel})).reverse(),
      favourite: v => isFavourite(prefs, v)};
  }

  // --- Memory -------------------------------------------------------------
  /* Videos recommended or opened, with the day only. "Watched" is not stored:
   * Mix Feed cannot tell, except from YouTube history when that is switched on. */
  function cleanMemory(raw, now = Date.now()) {
    const day = today(now), within = (d, kind) => Number.isInteger(d) && d <= day && day - d < RETENTION_DAYS[kind];
    return {
      shown: unique(list(raw?.shown).map(x => Array.isArray(x) && validId(x[0]) && within(x[1], 'shown') ? [x[0], x[1], Math.max(1, Math.min(99, Math.trunc(x[2]) || 1))] : null), x => x[0], LIMITS.shown),
      opened: unique(list(raw?.opened).map(x => Array.isArray(x) && validId(x[0]) && within(x[1], 'opened') ? [x[0], x[1]] : null), x => x[0], LIMITS.opened),
    };
  }
  function addShown(memory, ids, now = Date.now()) {
    const counts = new Map(memory.shown.map(x => [x[0], x[2]]));
    return cleanMemory({...memory, shown: [...memory.shown, ...[...new Set(ids)].map(id => [id, today(now), (counts.get(id) || 0) + 1])]}, now);
  }
  const addOpened = (memory, id, now = Date.now()) => cleanMemory({...memory, opened: [...memory.opened, [id, today(now)]]}, now);
  /* Videos recommended within the chosen number of days, each with a penalty that
   * is largest for those shown lately or often. Used only to order repeats. */
  function shownWithin(memory, days, now = Date.now()) {
    const out = new Map(), day = today(now);
    if (days > 0) for (const [id, d, n] of memory.shown) if (day - d < days) out.set(id, 0.3 * (1 - (day - d) / days) + 0.05 * Math.min(4, n - 1));
    return out;
  }

  const api = {LIMITS, RETENTION_DAYS, AVOID, cleanPrefs, isEmpty, change, sameCreator, ratingOf, isFavourite, topicSetting, topicLabel, realTopic, taste, cleanMemory, addShown, addOpened, shownWithin};
  if (node) module.exports = api;
  else globalThis.MixFeedPreferences = api;
})();
