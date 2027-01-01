/* Topic catalogue and search planning. Pure data and functions: no DOM, no network.
 * A topic is "Category/Subtopic" and records which search found a video. It says
 * nothing certain about the video itself. */
(() => {
  'use strict';
  const CATALOGUE = {
    // "Official music video" searches return recognisable songs far more often than "official audio".
    Music: {
      'Indie': ['indie pop official music video', 'indie rock official music video', 'independent artist lyric video'],
      'Rock': ['alternative rock official music video', 'post punk official music video', 'classic rock official music video'],
      'Hip hop': ['rap official music video', 'underground hip hop official video', 'hip hop official music video'],
      'Soul and R&B': ['R&B official music video', 'soul official music video', 'funk official music video'],
      'Electronic': ['house music official video', 'electronic official music video', 'synthwave official music video'],
      'Jazz': ['jazz official music video', 'modern jazz official music video', 'jazz vocal official music video'],
      'Classical': ['orchestra official music video', 'classical piano official music video', 'violin official music video'],
      'Folk and acoustic': ['folk song official music video', 'acoustic song official music video', 'singer songwriter official music video'],
      'Global sounds': ['latin official music video', 'world music official music video', 'afrobeats official music video'],
      'Pop': ['pop official music video', 'dream pop official music video', 'synth pop official music video'],
    },
    Gaming: {
      'Game design': ['game design analysis', 'level design explained', 'why this game works design'],
      'Game development': ['indie game devlog', 'how games are made', 'game engine development'],
      'Game history': ['video game history documentary', 'forgotten video games', 'console history'],
      'Retro gaming': ['retro gaming', 'classic PC games retrospective', 'arcade games restoration'],
      'Indie games': ['hidden gem indie games', 'indie game review', 'cozy games'],
      'RPGs': ['RPG games retrospective', 'JRPG analysis', 'open world RPG review'],
      'Strategy': ['strategy games gameplay', 'city builder game', 'grand strategy campaign'],
      'Speedrunning': ['speedrun explained', 'speedrun world record history', 'glitches explained speedrun'],
      'Game graphics': ['video game graphics explained', 'game animation breakdown', 'game rendering tricks'],
      'Storytelling': ['video game story analysis', 'narrative in games essay', 'game lore documentary'],
    },
    Technology: {
      'Software engineering': ['software engineering talk', 'programming project from scratch', 'system design explained'],
      'Open source': ['open source software worth using', 'linux desktop tour', 'self hosting at home'],
      'Hardware': ['computer hardware explained', 'building a custom PC', 'how CPUs work'],
      'Electronics': ['electronics repair', 'DIY electronics project', 'circuit design for beginners'],
      'Robotics': ['robotics project build', 'how robots are made', 'homemade robot'],
      'Artificial intelligence': ['artificial intelligence explained', 'machine learning project', 'how neural networks work'],
      'Security': ['cybersecurity explained', 'famous hacks documentary', 'cryptography explained'],
      'Computing history': ['history of computing documentary', 'vintage computer restoration', 'early internet history'],
      'Engineering': ['engineering explained', 'how infrastructure works', 'engineering failures'],
      'Gadgets and keyboards': ['mechanical keyboard build', 'interesting gadgets review', 'long term tech review'],
    },
    Science: {
      'Astronomy': ['astronomy explained', 'telescope images explained', 'black holes documentary'],
      'Physics': ['physics explained', 'quantum mechanics for beginners', 'physics demonstrations'],
      'Biology': ['how cells work', 'evolution explained', 'marine biology documentary'],
      'Chemistry': ['chemistry experiment', 'chemistry of everyday things', 'chemical reactions explained'],
      'Earth science': ['geology field trip', 'how volcanoes work', 'plate tectonics explained'],
      'Mathematics': ['mathematics visualized', 'unsolved math problems', 'beautiful math explained'],
      'Space exploration': ['space exploration documentary', 'spacecraft engineering', 'mars mission explained'],
      'Nature and ecology': ['ecology documentary', 'rewilding project', 'animal behaviour explained'],
      'Brain and mind': ['neuroscience explained', 'psychology experiment explained', 'how memory works'],
      'Discoveries': ['history of scientific discovery', 'accidental inventions', 'science experiment build'],
    },
    Movies: {
      'Film analysis': ['film analysis essay', 'movie themes explained', 'why this scene works'],
      'Cinematography': ['cinematography breakdown', 'lighting a film scene', 'camera movement in film'],
      'Editing': ['film editing techniques', 'editing breakdown movie scene', 'art of film editing'],
      'Screenwriting': ['screenwriting lessons from films', 'movie dialogue analysis', 'story structure in film'],
      'Animation': ['animation filmmaking process', 'stop motion behind the scenes', 'history of animation'],
      'Short films': ['award winning short film', 'animated short film', 'sci fi short film'],
      'Film history': ['film history documentary', 'silent film era', 'movie movements explained'],
      'World cinema': ['world cinema recommendations', 'japanese cinema analysis', 'french new wave explained'],
      'Effects and craft': ['practical effects behind the scenes', 'visual effects breakdown', 'film sound design'],
      'Retrospectives': ['movie retrospective', 'underrated movies', 'making of classic movie'],
    },
    Sports: {
      'Football tactics': ['football tactics explained', 'tactical analysis football match', 'football history documentary'],
      'Basketball': ['basketball analysis', 'basketball film breakdown', 'streetball documentary'],
      'Athletics': ['running race documentary', 'sprint technique explained', 'marathon training documentary'],
      'Tennis': ['tennis technique analysis', 'tennis match analysis', 'greatest tennis rivalries'],
      'Cycling': ['cycling race analysis', 'bikepacking film', 'mountain biking trail'],
      'Motorsport': ['formula 1 engineering explained', 'rally racing documentary', 'motorsport history'],
      'Climbing and outdoors': ['rock climbing film', 'bouldering session', 'mountaineering documentary'],
      'Combat sports': ['boxing technique breakdown', 'judo highlights explained', 'martial arts documentary'],
      'Athlete stories': ['athlete interview', 'sports documentary', 'underdog sports story'],
      'Unusual sports': ['unusual sports around the world', 'freediving film', 'Olympic sports explained'],
    },
    Travel: {
      'Train journeys': ['scenic train journey', 'sleeper train review', 'longest train ride'],
      'Hiking': ['mountain hiking film', 'long distance hike', 'solo backpacking trip'],
      'Local culture': ['village life documentary', 'local culture travel', 'living with locals travel'],
      'Food travel': ['street food travel', 'regional food tour', 'night market tour'],
      'Hidden places': ['hidden destinations', 'remote island documentary', 'least visited countries'],
      'Cities': ['city walking tour', 'urban planning city explained', 'city history tour'],
      'Nature': ['national parks documentary', 'wildlife safari film', 'northern lights trip'],
      'Road trips': ['road trip documentary', 'van life journey', 'motorcycle travel documentary'],
      'Travel skills': ['budget travel tips', 'how to pack light', 'solo travel advice'],
      'Abandoned places': ['urban exploration', 'abandoned places documentary', 'ghost town history'],
    },
    History: {
      'Ancient world': ['ancient civilizations documentary', 'daily life in ancient rome', 'ancient egypt history'],
      'Medieval': ['medieval history documentary', 'medieval castle life', 'medieval warfare explained'],
      'Archaeology': ['archaeology documentary', 'archaeological dig discovery', 'lost city archaeology'],
      'Modern history': ['20th century history documentary', 'cold war history', 'industrial revolution explained'],
      'History of ideas': ['history of science', 'history of philosophy', 'history of medicine'],
      'Mysteries': ['history mystery', 'unsolved historical mystery', 'historical hoax'],
      'Architecture': ['historical architecture', 'how cathedrals were built', 'history of bridges'],
      'Everyday life': ['history of everyday objects', 'historical cooking recipe', 'historical clothing'],
      'Maritime': ['shipwreck documentary', 'age of sail history', 'polar exploration history'],
      'Empires and maps': ['rise and fall of empires', 'history of maps', 'silk road history'],
    },
    Fitness: {
      'Strength': ['strength training for beginners', 'proper lifting technique', 'strength programming explained'],
      'Mobility': ['mobility routine', 'stretching routine full body', 'posture exercises'],
      'Bodyweight': ['bodyweight workout', 'calisthenics progression', 'home workout no equipment'],
      'Running': ['running technique', 'couch to 5k advice', 'trail running film'],
      'Exercise science': ['exercise science explained', 'muscle growth research', 'recovery science'],
      'Nutrition': ['sports nutrition explained', 'healthy meal prep', 'protein myths'],
      'Yoga and pilates': ['yoga for beginners', 'pilates routine', 'yoga flow'],
      'Endurance': ['endurance training explained', 'cycling training', 'swimming technique'],
      'Habits': ['building exercise habits', 'sleep and fitness', 'walking benefits explained'],
      'Stories': ['fitness documentary', 'training with an athlete', 'fitness transformation documentary'],
    },
    Cooking: {
      'Home cooking': ['home cooking dinner', 'easy weeknight recipes', 'one pot meal recipe'],
      'Baking': ['baking bread', 'sourdough for beginners', 'pastry technique'],
      'Technique': ['cooking technique explained', 'knife skills', 'how to make sauces'],
      'Regional cuisine': ['regional italian recipe', 'traditional indian recipe', 'japanese home cooking'],
      'Street food': ['street food', 'street food vendor documentary', 'dumpling making'],
      'Vegetarian': ['vegetarian recipes', 'plant based dinner', 'lentil recipe'],
      'Food science': ['food science explained', 'fermentation at home', 'why recipes work'],
      'Professional kitchens': ['restaurant kitchen documentary', 'chef day in the life', 'professional chef cooks at home'],
      'Food history': ['history of food', 'ancient recipe recreated', 'traditional food making'],
      'Desserts and drinks': ['dessert recipe', 'coffee brewing guide', 'chocolate making'],
    },
    Art: {
      'Drawing': ['drawing fundamentals', 'sketchbook tour', 'figure drawing lesson'],
      'Painting': ['watercolor painting process', 'oil painting process', 'painting restoration'],
      'Ceramics': ['pottery', 'ceramics studio process', 'wheel throwing'],
      'Photography': ['street photography', 'film photography', 'landscape photography trip'],
      'Art history': ['art history explained', 'famous painting analysis', 'artist documentary'],
      'Sculpture': ['sculpture process', 'stone carving', 'wood carving'],
      'Lettering and print': ['calligraphy', 'printmaking process', 'bookbinding'],
      'Illustration and design': ['illustration process', 'graphic design explained', 'poster design process'],
      'Craft': ['origami', 'woodworking project', 'textile weaving process'],
      'Digital art': ['digital painting process', 'concept art process', '3D modelling art process'],
    },
    Finance: {
      'Personal finance': ['personal budgeting', 'financial literacy basics', 'paying off debt strategies'],
      'Macroeconomics': ['economics explained country', 'inflation explained', 'how central banks work'],
      'Economic history': ['economic history documentary', 'great depression explained', 'history of money'],
      'Business documentaries': ['business documentary', 'how a company makes money', 'rise of a brand documentary'],
      'Investing education': ['index fund investing explained', 'how bonds work', 'investing basics for beginners'],
      'Corporate failures': ['corporate failure documentary', 'why companies collapse', 'bankruptcy story business'],
      'Financial psychology': ['behavioral economics', 'psychology of money', 'why we overspend'],
      'Financial scams': ['financial fraud documentary', 'ponzi scheme explained', 'scam investigation finance'],
      'Entrepreneurship': ['small business story', 'starting a business lessons', 'founder interview'],
      'Business strategy': ['business strategy case study', 'pricing strategy explained', 'supply chain explained'],
    },
  };
  // Single-subject searches for broad discovery, outside the categories above.
  const BROAD_SUBJECTS = [
    'jazz piano', 'card magic', 'beatbox', 'linguistics', 'aquascaping', 'bird watching', 'stand up comedy', 'math puzzle',
    'blacksmith', 'fingerstyle guitar', 'deep sea', 'bonsai', 'philosophy', 'board games', 'tiny house', 'restoration',
    'gardening', 'skateboarding', 'language learning', 'wildlife', 'knife making', 'chess', 'drone footage', 'drum cover',
    'beekeeping', 'model trains', 'puppetry', 'lock picking', 'weather explained', 'typography', 'theatre', 'sailing',
    'watchmaking', 'mushroom foraging', 'dance', 'public speaking', 'paper craft', 'car restoration', 'farming', 'poetry',
  ];
  const BROAD = 'Broad';
  const CATEGORIES = Object.freeze(Object.keys(CATALOGUE));
  const broadTopics = BROAD_SUBJECTS.map(name => ({name, queries: [name, name + ' documentary', name + ' for beginners']}));
  const topicsOf = new Map(CATEGORIES.map(c => [c, Object.entries(CATALOGUE[c]).map(([name, queries]) => ({name, queries}))]));
  topicsOf.set(BROAD, broadTopics);

  // Custom categories have no catalogue, so vary the kind of video instead.
  const CUSTOM_ANGLES = [['Popular', ''], ['Documentary', ' documentary'], ['Beginners', ' for beginners'], ['History', ' history'],
    ['Explained', ' explained'], ['Interviews', ' interview'], ['Reviews', ' review'], ['Behind the scenes', ' behind the scenes'], ['Tutorials', ' tutorial']];
  const subtopics = category => topicsOf.get(category) || CUSTOM_ANGLES.map(([name, suffix]) => ({name, queries: [category + suffix]}));

  // Categories worth trying for someone who likes another one.
  const ADJACENT = Object.freeze({Music: ['Art', 'Movies', 'History'], Gaming: ['Technology', 'Movies', 'Art'], Technology: ['Science', 'Gaming', 'Finance'],
    Science: ['Technology', 'History', 'Travel'], Movies: ['Art', 'History', 'Music'], Sports: ['Fitness', 'Travel', 'Gaming'], Travel: ['Cooking', 'History', 'Science'],
    History: ['Travel', 'Science', 'Movies'], Fitness: ['Sports', 'Cooking', 'Science'], Cooking: ['Travel', 'Fitness', 'Science'], Art: ['Music', 'Movies', 'History'],
    Finance: ['Technology', 'History', 'Science']});
  // Liked topics are searched more often, so they need more ways to ask.
  const DEEPER = ['', ' documentary', ' explained', ' underrated'];
  const deeper = (category, topic) => category === 'Music' ? topic.queries : DEEPER.flatMap(x => topic.queries.map(q => q.endsWith(x) ? q : q + x));

  // Least recently used, with ties broken at random. History is an ordered set of searches.
  function leastRecent(options, lastUse, rng) {
    let best = [], oldest = Infinity;
    for (const option of options) {
      const used = lastUse(option);
      if (used < oldest) { oldest = used; best = [option]; } else if (used === oldest) best.push(option);
    }
    return best[Math.min(best.length - 1, Math.floor(rng() * best.length))];
  }
  const MAX_SEARCH_HISTORY = 400;

  /* Choose the next search and remember it. Rotates through categories, then
   * subtopics, then searches, so consecutive calls differ as much as possible.
   * Lasting preferences shift the odds: topics the user never wants are not
   * searched, disliked ones rarely, and liked ones more often but never for most
   * searches. "surprisePct" always stays reserved for something else, half of it
   * close to what the user likes and half anywhere. */
  const LIKED = 0.15, LIKED_SHARE = 0.35, LEARNED_SHARE = 0.5, COOLDOWN = 3;
  function planSearch({category = 'All', interests = [], customCategories = [], surprisePct = 20, taste = null}, history, rng = Math.random) {
    const order = new Map([...history].map((query, i) => [query, i]));
    const queryUse = query => order.get(query) ?? -1;
    const topicUse = topic => Math.max(...topic.queries.map(queryUse));
    const categoryUse = name => Math.max(...subtopics(name).map(topicUse));
    const opinion = (name, topic) => taste ? taste.topicScore(name + '/' + topic.name) : 0;
    const open = name => subtopics(name).filter(topic => !taste?.blockedTopics.has(name + '/' + topic.name));
    const latest = new Set([...history].slice(-COOLDOWN));
    const rested = (name, topic) => !deeper(name, topic).some(q => latest.has(q));

    // Topics learned from feedback, if their category still exists.
    const known = new Set([...CATEGORIES, BROAD, ...customCategories]);
    const liked = !taste || category !== 'All' ? [] : taste.topics.filter(x => x.score > LIKED && known.has(categoryOf(x.topic))).map(x => {
      const name = categoryOf(x.topic), topic = open(name).find(t => name + '/' + t.name === x.topic);
      return topic && {name, topic};
    }).filter(Boolean);
    const finish = (name, topic, reason, interest = '', near = '') => {
      const fond = opinion(name, topic) > LIKED, query = leastRecent(fond ? deeper(name, topic) : topic.queries, queryUse, rng);
      history.delete(query); history.add(query);
      while (history.size > MAX_SEARCH_HISTORY) history.delete(history.values().next().value);
      return {query, topic: name + '/' + topic.name, category: name, interest, reason, near};
    };

    let choices, interest = '', reason = 'search', near = '';
    if (category !== 'All' && category !== 'Discovery') choices = [category];
    else {
      const everything = [...CATEGORIES, BROAD].filter(name => open(name).length);
      const personal = category === 'All' && interests.length > 0;
      const surprise = (personal || liked.length > 0) && rng() * 100 < surprisePct;
      if (liked.length && !surprise) {
        // Without chosen interests, trust grows with the number of liked topics.
        const share = personal ? LIKED_SHARE : Math.min(LEARNED_SHARE, 0.2 * liked.length), ready = liked.filter(x => rested(x.name, x.topic));
        if (ready.length && rng() < share) {
          const {name, topic} = leastRecent(ready, x => topicUse({queries: deeper(x.name, x.topic)}), rng);
          return finish(name, topic, 'liked');
        }
      }
      if (personal && !surprise) choices = interests;
      else {
        const anchors = [...new Set([...interests, ...liked.map(x => x.name)])];
        const adjacent = !surprise ? [] : anchors.flatMap(a => (ADJACENT[a] || []).filter(name => !anchors.includes(name) && everything.includes(name)).map(name => ({name, near: a})));
        if (adjacent.length && rng() < 0.5) {
          const pick = leastRecent(adjacent, x => categoryUse(x.name), rng);
          choices = [pick.name]; reason = 'adjacent'; near = pick.near;
        } else {
          const rest = personal ? everything.filter(name => !interests.includes(name)) : everything;
          choices = rest.length ? rest : [...CATEGORIES, BROAD];
        }
      }
    }
    const chosen = leastRecent(choices, categoryUse, rng);
    if (choices === interests) { interest = chosen; reason = 'interest'; }
    let topics = open(chosen);
    if (!topics.length) topics = subtopics(chosen);
    // The more a topic is disliked, the more often it is passed over.
    const welcome = topics.filter(topic => { const n = opinion(chosen, topic); return n >= 0 || rng() >= -1.2 * n; });
    if (welcome.length) topics = welcome;
    const fond = topics.filter(topic => opinion(chosen, topic) > LIKED && rested(chosen, topic));
    const topic = fond.length && rng() < LIKED_SHARE ? leastRecent(fond, t => topicUse({queries: deeper(chosen, t)}), rng) : leastRecent(topics, topicUse, rng);
    return finish(chosen, topic, reason, interest, near);
  }

  // "seed:<video ID>" marks related videos that share a starting point.
  const seedTopic = id => 'seed:' + id;
  const categoryOf = topic => typeof topic === 'string' && !topic.startsWith('seed:') && topic.includes('/') ? topic.slice(0, topic.lastIndexOf('/')) : '';

  const api = {CATEGORIES, BROAD, ADJACENT, MAX_SEARCH_HISTORY, subtopics, planSearch, seedTopic, categoryOf};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.MixFeedTopics = api;
})();
