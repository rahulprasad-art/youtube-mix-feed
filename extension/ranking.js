/* Ranking and diversity. Pure functions: no DOM, no network, no storage.
 * Everything here uses metadata YouTube showed us. Unknown values are neutral,
 * and view counts are deliberately not a signal. */
(() => {
  'use strict';
  const T = typeof module !== 'undefined' && module.exports ? require('./topics.js') : globalThis.MixFeedTopics;
  const SOURCES = Object.freeze(['subs', 'similar', 'random']);

  /* How much each signal counts, per source. Each signal returns 0 to 1.
   * "variety" is random: enough to keep feeds from being identical, never
   * enough to lift a poor candidate over a clearly better one. */
  const WEIGHTS = Object.freeze({
    subs: Object.freeze({position: 0.55, freshness: 0.30, interest: 0.10, variety: 0.05}),
    similar: Object.freeze({position: 0.45, freshness: 0.10, interest: 0.15, newCreator: 0.10, variety: 0.20}),
    random: Object.freeze({position: 0.40, freshness: 0.10, interest: 0.15, newCreator: 0.15, variety: 0.20}),
  });
  // Cost of repeating something already chosen for this batch.
  const DIVERSITY = Object.freeze({channel: 0.40, topic: 0.15, channelCap: 2, nearbyChannel: 0.60, nearbyTopic: 0.35, nearbySource: 0.12});
  // How far lasting feedback moves a score. Dislikes count for more than likes,
  // so the feed obeys them without narrowing to what was liked before.
  const TASTE = Object.freeze({liked: 0.30, disliked: 0.60});
  const HALF_LIFE_DAYS = Object.freeze({subs: 14, similar: 365, random: 365});

  const fold = v => String(v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

  // --- Metadata -----------------------------------------------------------
  const UNIT_DAYS = {second: 1 / 86400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365};
  const agePatterns = new Map();
  /* Phrases such as "3 weeks ago" or "vor 3 Wochen", from the browser's own
   * translations. Several numbers cover languages with several plural forms. */
  function patternsFor(language) {
    if (agePatterns.has(language)) return agePatterns.get(language);
    const byPhrase = new Map();
    for (const style of ['long', 'short']) {
      let format;
      try { format = new Intl.RelativeTimeFormat(language, {style, numeric: 'always'}); } catch { format = new Intl.RelativeTimeFormat('en', {style, numeric: 'always'}); }
      for (const unit of Object.keys(UNIT_DAYS)) for (const n of [1, 2, 3, 5, 11, 22]) {
        const phrase = fold(format.format(-n, unit));
        if (phrase.includes(String(n))) byPhrase.set(phrase.replace(String(n), '#'), unit);
      }
    }
    const list = [...byPhrase].sort((a, b) => b[0].length - a[0].length).map(([phrase, unit]) => ({unit,
      pattern: new RegExp('(?<![\\p{L}\\p{N}.,])' + phrase.split('#').map(x => x.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&').replace(/ /g, '\\s*')).join('(\\d{1,3})') + '(?![\\p{L}\\p{N}])', 'u')}));
    agePatterns.set(language, list);
    return list;
  }
  // Age in days from a video's date text, or null when it is not understood.
  function ageDays(text, language = 'en') {
    const value = fold(text);
    if (!value) return null;
    for (const {unit, pattern} of patternsFor(language)) { const m = pattern.exec(value); if (m) return Number(m[1]) * UNIT_DAYS[unit]; }
    return language === 'en' ? null : ageDays(text, 'en');
  }

  const STOP_WORDS = new Set(('a an and are as at be by for from how i in is it its my of on or our part than that the this to vs was we what when why with you your ' +
    'official video full hd 4k new').split(' '));
  const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
  const tokenCache = new WeakMap();
  function titleTokens(title) {
    const out = new Set();
    for (const word of fold(title).replace(/['’]/g, '').match(/[\p{L}\p{N}\p{M}]+/gu) || []) {
      if (UNSPACED.test(word)) { const c = [...word]; if (c.length < 2) out.add(word); for (let i = 0; i + 1 < c.length; i++) out.add(c[i] + c[i + 1]); }
      else if (!STOP_WORDS.has(word)) out.add(word);
    }
    return out;
  }
  function tokensOf(v) {
    let tokens = tokenCache.get(v);
    if (!tokens) tokenCache.set(v, tokens = titleTokens(v.title));
    return tokens;
  }
  /* Substantially the same title: re-uploads, mirrors and lightly edited copies.
   * Very short titles say too little, so those must match completely. Different
   * numbers mean different episodes, years or parts, not copies. */
  function nearDuplicate(a, b) {
    const x = tokensOf(a), y = tokensOf(b), small = Math.min(x.size, y.size);
    if (!small) return false;
    const numbers = tokens => [...tokens].filter(t => /^\p{N}+$/u.test(t)).sort().join();
    if (numbers(x) && numbers(y) && numbers(x) !== numbers(y)) return false;
    let shared = 0;
    for (const t of x) if (y.has(t)) shared++;
    if (small < 3) return small === 2 && shared === 2 && x.size === y.size;
    return shared / (x.size + y.size - shared) >= 0.75;
  }

  // --- Scoring ------------------------------------------------------------
  const SIGNALS = {
    // Order on the page it came from: newest for subscriptions, relevance elsewhere.
    position: (v, index) => 1 / (1 + (Number.isInteger(v.rank) ? v.rank : index) / 20),
    freshness: (v, index, ctx, source) => Number.isFinite(v.age) && v.age >= 0 ? 2 ** (-v.age / HALF_LIFE_DAYS[source]) : 0.5,
    // Found through a chosen interest, or naming one in its title.
    interest: (v, index, ctx) => {
      if (!ctx.interests.length) return 0;
      if (ctx.interests.some(x => x.name === T.categoryOf(v.topic))) return 1;
      const tokens = tokensOf(v);
      return ctx.interests.some(x => x.tokens.length && x.tokens.every(t => tokens.has(t))) ? 0.7 : 0;
    },
    newCreator: (v, index, ctx) => !v.channel ? 0.5 : ctx.knownCreators.has(fold(v.channel)) ? 0 : 1,
    variety: (v, index, ctx) => ctx.rng(),
  };
  function rankingContext({interests = [], knownCreators = [], rng = Math.random, taste = null} = {}) {
    return {taste, interests: interests.map(name => ({name, tokens: [...titleTokens(name)]})), knownCreators: new Set(knownCreators.map(fold)), rng};
  }
  function score(v, source, index, ctx, weights = WEIGHTS) {
    let total = 0;
    for (const [signal, weight] of Object.entries(weights[source])) total += weight * SIGNALS[signal](v, index, ctx, source);
    const liking = ctx.taste ? ctx.taste.score(v) : 0;
    return total + liking * (liking > 0 ? TASTE.liked : TASTE.disliked);
  }

  // --- Diversity ----------------------------------------------------------
  /* Different searches wanted for a quota, and how many cards one topic may
   * supply. Requests are scarce, so a first feed uses few topics. Saved videos
   * from earlier pages add more, and the cap tightens as they do. */
  const searchPages = quota => quota < 10 ? 1 : 2;
  const topicCap = (source, quota, available = 1) => source === 'subs' ? Infinity : Math.max(2, Math.ceil(quota / Math.max(source === 'random' ? searchPages(quota) : 1, Math.min(4, available))) + 1);

  /* Fill a batch from ranked pools.
   *   pools     {source: [video]}, already filtered by blocks and exclusions
   *   target    {source: count}, the wanted distribution
   *   weight    {source: number}, used to share out any shortfall
   *   locked    cards already on screen that belong to this batch
   *   shown     cards to diversify against without counting them
   *   recent    videos shown lately: a Set, or a Map of ID to penalty
   *   previous  earlier batches: only near-duplicate titles are avoided
   *   strict    stop at the soft limits instead of relaxing them
   * Soft limits relax in order (topic, then channel) before a source gives way
   * to another, and unseen videos always come before recently shown ones.
   * Videos close to something disliked are the last resort.
   * Near-duplicates are never used to fill a gap. */
  function compose({pools, target, weight, total, caps = {}, recent = new Set(), allowRecent = true, strict = false, locked = [], shown = [], previous = [], ctx}) {
    const channels = new Map(), topics = new Map(), titles = [...previous], counts = {subs: 0, similar: 0, random: 0}, result = [];
    const bump = (map, key) => { if (key) map.set(key, (map.get(key) || 0) + 1); };
    const note = v => { bump(channels, fold(v.channel)); bump(topics, v.topic); titles.push(v); };
    shown.forEach(note);
    for (const v of locked) { note(v); counts[v.src]++; result.push({v, base: score(v, v.src, result.length, ctx)}); }
    const ranked = Object.fromEntries(SOURCES.map(k => [k, (pools[k] || []).map((v, i) => ({v, base: score(v, k, i, ctx)}))]));

    const avoided = v => !!ctx.taste?.avoid(v), penalty = id => typeof recent.get === 'function' ? recent.get(id) || 0 : 0;
    function take(source, repeat, disliked, channelCap, cap) {
      const pool = ranked[source];
      for (;;) {
        let best = -1, bestValue = -Infinity;
        for (let i = 0; i < pool.length; i++) {
          const {v, base} = pool[i];
          if (!repeat && recent.has(v.id) || !disliked && avoided(v)) continue;
          const sameChannel = channels.get(fold(v.channel)) || 0, sameTopic = topics.get(v.topic) || 0;
          if (sameChannel >= channelCap || sameTopic >= cap) continue;
          const value = base - sameChannel * DIVERSITY.channel - sameTopic * DIVERSITY.topic - penalty(v.id);
          if (value > bestValue) { bestValue = value; best = i; }
        }
        if (best < 0) return false;
        const [entry] = pool.splice(best, 1);
        if (titles.some(other => nearDuplicate(entry.v, other))) continue;
        const v = {...entry.v, src: source};
        note(v); counts[source]++; result.push({v, base: entry.base});
        return true;
      }
    }
    const limits = source => caps[source] ?? topicCap(source, target[source], new Set((pools[source] || []).map(v => v.topic)).size);
    const stages = strict ? [s => [DIVERSITY.channelCap, limits(s)]]
      : [s => [DIVERSITY.channelCap, limits(s)], () => [DIVERSITY.channelCap, Infinity], () => [Infinity, Infinity]];
    for (const [repeat, disliked] of allowRecent ? [[false, false], [true, false], [true, true]] : [[false, false]]) {
      for (const stage of stages) for (const k of SOURCES) while (result.length < total && counts[k] < target[k] && take(k, repeat, disliked, ...stage(k))) { /* fill quota */ }
      if (!strict) for (const stage of stages) while (result.length < total) {
        const order = SOURCES.filter(k => weight[k] > 0).sort((a, b) => counts[a] / weight[a] - counts[b] / weight[b]);
        if (!order.some(k => take(k, repeat, disliked, ...stage(k)))) break;
      }
    }
    return {items: arrange(result), counts};
  }

  // Best first, but keep the same creator, topic and source apart within a row.
  function arrange(entries) {
    const left = [...entries], out = [];
    while (left.length) {
      const row = out.slice(-4);
      let best = 0, bestValue = -Infinity;
      left.forEach(({v, base}, i) => {
        let value = base;
        if (v.channel && row.some(x => fold(x.channel) === fold(v.channel))) value -= DIVERSITY.nearbyChannel;
        if (v.topic) value -= DIVERSITY.nearbyTopic * row.filter(x => x.topic === v.topic).length;
        value -= DIVERSITY.nearbySource * row.slice(-2).filter(x => x.src === v.src).length;
        if (value > bestValue) { bestValue = value; best = i; }
      });
      out.push(left.splice(best, 1)[0].v);
    }
    return out;
  }

  const api = {SOURCES, WEIGHTS, DIVERSITY, TASTE, ageDays, titleTokens, nearDuplicate, rankingContext, score, searchPages, topicCap, compose, arrange};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.MixFeedRanking = api;
})();
