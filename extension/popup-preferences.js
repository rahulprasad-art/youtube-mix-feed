// "Your preferences" in the popup: what one YouTube account's feedback has taught Mix Feed.
'use strict';
(async () => {
  const api = browser, E = globalThis.MixFeedEngine, P = globalThis.MixFeedPreferences;
  const $ = id => document.getElementById(id), status = $('status');
  let tabId, active = null, legacyOpened = 0;
  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

  async function send(message) {
    try { const result = await api.runtime.sendMessage(message); if (result?.ok) { status.textContent = ''; return result; } } catch { /* reported below */ }
    status.textContent = 'Could not save preferences. Please try again.';
    return null;
  }
  // Edit, then show what was actually saved.
  const run = async message => { const result = await send({id: active?.id, ...message}); await load(); return result; };
  const edit = change => run({type: 'edit', change});
  // Destructive buttons ask for a second click instead of opening a dialog.
  function confirmed(button, question, action) {
    const label = button.textContent;
    let timer = null;
    button.addEventListener('click', () => {
      if (timer) { clearTimeout(timer); timer = null; action(); return; }
      button.textContent = question;
      timer = setTimeout(() => { timer = null; button.textContent = label; }, 5000);
    });
  }
  function fill(id, rows, empty) { $(id).replaceChildren(...(rows.length ? rows : [el('p', {className: 'empty', textContent: empty})])); }
  function row(name, label, remove, ...extra) {
    const button = el('button', {type: 'button', textContent: '×'});
    button.setAttribute('aria-label', label + ' ' + name);
    button.addEventListener('click', remove);
    return el('div', {className: 'block-row'}, el('span', {textContent: name}), ...extra, button);
  }

  function renderTopics(prefs) {
    const taste = P.taste(prefs), rows = [...taste.topics].sort((a, b) => b.score - a.score).map(({topic, set, score}) => {
      const name = topic.startsWith('Broad/') ? P.topicLabel(topic) : topic.replace('/', ' › ');
      const learned = prefs.ratings.some(x => x.topic === topic);
      const choice = el('select'), options = [['1', 'More'], ['-1', 'Less'], ['0', 'Never']];
      if (learned || set === null) options.unshift(['', 'Learned: ' + (score > 0 ? 'more' : 'less')]);
      // With a setting in place the learned direction is not what applies, so do not claim one.
      if (learned && set !== null) options[0][1] = 'Learned';
      choice.append(...options.map(([value, textContent]) => el('option', {value, textContent})));
      choice.value = set === null ? '' : String(set);
      choice.setAttribute('aria-label', 'How much ' + name);
      choice.addEventListener('change', () => edit({kind: 'topic', topic, value: choice.value === '' ? null : Number(choice.value)}));
      return row(name, 'Forget topic', () => edit({kind: 'forgetTopic', topic}), choice);
    });
    fill('topicPrefs', rows, 'None yet');
  }
  function renderProfile(data) {
    active = data.active;
    $('profile').hidden = !active;
    $('profileNote').textContent = !active ? 'Open YouTube with Mix Feed on to see the preferences for your account.'
      : active.id === 'guest' ? 'For YouTube while signed out.' : 'For the YouTube account you used last' + (active.number ? ' (account ' + active.number + ')' : '') + '.';
    if (active) {
      const prefs = active.prefs, newest = [...prefs.ratings].reverse();
      renderTopics(prefs);
      fill('favouriteList', [...prefs.favourites].reverse().map(x => row(x.channel, 'Remove favourite', () => edit({kind: 'favourite', value: false, item: x}))), 'None yet');
      const ratings = value => newest.filter(x => x.value === value).map(x => row(x.title || x.id, 'Forget', () => edit({kind: 'rate', value: null, item: x})));
      fill('likedList', ratings(1), 'None yet'); fill('dislikedList', ratings(-1), 'None yet');
      $('resetPrefs').disabled = P.isEmpty(prefs);
    }
    const shown = active?.memory.shown.length || 0, opened = legacyOpened + (active?.memory.opened.length || 0);
    $('clearShown').textContent = 'Clear recommendation history (' + shown + ')'; $('clearShown').disabled = !shown;
    $('clearOpened').textContent = 'Clear opened videos (' + opened + ')'; $('clearOpened').disabled = !opened;
    renderOthers(data.others);
  }
  function renderOthers(others) {
    $('otherProfiles').hidden = !others.length;
    $('profileList').replaceChildren(...others.map(x => {
      const name = x.id === 'guest' ? 'Signed out' : 'Account ' + x.number, actions = el('div', {className: 'custom-row'});
      // Offered only when the current account has nothing of its own to mix with.
      if (active && active.id !== 'guest' && x.id !== 'guest' && P.isEmpty(active.prefs)) {
        const use = el('button', {type: 'button', textContent: 'Use for my account'});
        confirmed(use, 'Same person? Click again', () => run({type: 'adopt', from: x.id}));
        actions.append(use);
      }
      const remove = el('button', {type: 'button', textContent: 'Delete'});
      confirmed(remove, 'Delete? Click again', () => run({type: 'delete', id: x.id}));
      actions.append(remove);
      return el('div', {}, el('p', {textContent: name + ', last used ' + new Date(x.used).toLocaleDateString() + ': ' + x.ratings + ' rated, ' + x.favourites + ' favourites, ' + x.topics + ' topics'}), actions);
    }));
  }
  async function load() {
    const saved = await api.storage.local.get({openedVideos: [], memoryDays: E.DEFAULTS.memoryDays}), settings = E.settings(saved);
    legacyOpened = settings.openedVideos.length; $('memoryDays').value = String(settings.memoryDays);
    const data = await api.runtime.sendMessage({type: 'profiles', tabId});
    if (!data?.ok) throw new Error('No answer');
    renderProfile(data);
  }

  confirmed($('resetPrefs'), 'Reset everything above? Click again', () => edit({kind: 'reset'}).then(() => { $('resetPrefs').textContent = 'Reset learned preferences'; }));
  $('clearShown').addEventListener('click', () => run({type: 'forget', what: 'shown'}));
  $('clearOpened').addEventListener('click', async () => {
    try { await api.storage.local.set({openedVideos: []}); } catch { status.textContent = 'Could not save settings. Please try again.'; return; }
    if (active) await run({type: 'forget', what: 'opened'}); else await load();
  });
  $('memoryDays').addEventListener('change', () => api.storage.local.set({memoryDays: Number($('memoryDays').value)}).catch(() => { status.textContent = 'Could not save settings. Please try again.'; }));
  try { tabId = (await api.tabs.query({active: true, currentWindow: true}))[0]?.id; } catch { /* fall back to the last account used */ }
  try { await load(); } catch { $('profileNote').textContent = 'Could not load preferences. Reopen this popup.'; }
})();
