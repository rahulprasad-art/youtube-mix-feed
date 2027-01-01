/* Request budget and cooldowns, shared by every YouTube tab. Pure functions.
 *
 * YouTube does not publish what it allows, so these numbers are cautious guesses.
 * After a limit Mix Feed waits, each time longer, and then tries one request. It
 * never tries to get around a limit. */
(() => {
  'use strict';
  const MINUTE = 60000, HOUR = 60 * MINUTE;
  // At most this many requests in each period, over all tabs.
  const BUDGET = Object.freeze([[MINUTE, 10], [10 * MINUTE, 30], [HOUR, 90]].map(Object.freeze));
  // Requests nobody asked for may use only part of it.
  const BACKGROUND_SHARE = 0.5;
  const COOLDOWNS = Object.freeze([5, 15, 30, 60, 120, 240].map(n => n * MINUTE));
  // Without another limit for this long, the next cooldown starts small again.
  const FORGIVE = 6 * HOUR, LONGEST = 24 * HOUR, PROBE_MS = 15000;

  /* requests  times of recent requests
   * until     end of the current cooldown
   * strikes   limits in a row, which decide the next cooldown
   * probing   true until one request has succeeded after a limit */
  const past = (t, now) => Number.isFinite(t) && t > 0 && t <= now ? t : 0;
  function clean(raw, now = Date.now()) {
    const at = past(raw?.at, now), remembered = at > 0 && now - at < LONGEST;
    return {
      requests: (Array.isArray(raw?.requests) ? raw.requests : []).filter(t => past(t, now) && now - t < HOUR).sort((a, b) => a - b).slice(-200),
      until: Number.isFinite(raw?.until) && raw.until > now ? Math.min(raw.until, now + LONGEST) : 0,
      strikes: remembered && Number.isInteger(raw?.strikes) ? Math.max(0, Math.min(COOLDOWNS.length, raw.strikes)) : 0,
      at, probing: remembered && raw?.probing === true, probe: past(raw?.probe, now),
    };
  }
  // Ask before every request. Returns {ok} or {ok:false, reason, wait} and the new state.
  function permit(raw, now = Date.now(), {background = false} = {}) {
    const state = clean(raw, now), refuse = (reason, wait) => ({ok: false, reason, wait: Math.max(1, Math.ceil(wait)), state});
    if (now < state.until) return refuse('cooldown', state.until - now);
    for (const [period, max] of BUDGET) {
      const allowed = background ? Math.floor(max * BACKGROUND_SHARE) : max, used = state.requests.filter(t => now - t < period);
      if (used.length >= allowed) return refuse('budget', used[used.length - allowed] + period - now);
    }
    if (state.probing) {
      if (background) return refuse('budget', MINUTE);
      if (state.probe && now - state.probe < PROBE_MS) return refuse('probe', state.probe + PROBE_MS - now);
      state.probe = now;
    }
    state.requests.push(now);
    return {ok: true, probe: state.probing, state};
  }
  // Several answers can report the same limit. Only the first one counts.
  function onLimit(raw, now = Date.now(), retryAfter = 0) {
    const state = clean(raw, now), asked = Math.min(LONGEST, Math.max(0, Number(retryAfter) || 0));
    if (now < state.until) return {...state, until: Math.max(state.until, now + asked)};
    const strikes = Math.min(COOLDOWNS.length, (now - state.at < FORGIVE ? state.strikes : 0) + 1);
    return {...state, strikes, at: now, until: now + Math.max(COOLDOWNS[strikes - 1], asked), probing: true, probe: 0};
  }
  const onSuccess = (raw, now = Date.now()) => ({...clean(raw, now), probing: false, probe: 0});

  // Retry-After holds either seconds or a date.
  function retryAfterMs(value, now = Date.now()) {
    const text = String(value ?? '').trim();
    if (!text) return 0;
    const wait = /^\d+$/.test(text) ? Number(text) * 1000 : Date.parse(text) - now;
    return Number.isFinite(wait) ? Math.min(LONGEST, Math.max(0, wait)) : 0;
  }
  const isLimitStatus = status => status === 429 || status === 403 || status === 503;
  /* Google's "unusual traffic" page can arrive with a normal status. It is small
   * and has no video data, so a video that merely mentions it is not mistaken for it. */
  function isChallenge(html) {
    const text = String(html ?? '');
    return text.length < 300000 && !/ytInitialData/.test(text) && /\/sorry\/|captcha-form|g-recaptcha|unusual traffic|automated quer(?:y|ies)/i.test(text);
  }
  // 75 seconds is "1:15", 2 hours is "2:00:00".
  function countdown(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000)), pad = n => String(n).padStart(2, '0'), h = Math.floor(s / 3600);
    return (h ? h + ':' + pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  const api = {BUDGET, BACKGROUND_SHARE, COOLDOWNS, FORGIVE, LONGEST, PROBE_MS, clean, permit, onLimit, onSuccess, retryAfterMs, isLimitStatus, isChallenge, countdown};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.MixFeedNetwork = api;
})();
