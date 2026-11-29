/* HackerTube — a YouTube-style front end for videos recommended on Hacker News.
   No accounts and no server: everything personal lives in localStorage. */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let V = [];          // all videos, best first
let BY = new Map();  // id -> video
let TOPICS = [];     // [{group, topics:[{slug,label,n}]}]
let TL = {};         // slug -> label
let TG = {};         // slug -> group
let HAS_VIEWS = false;
const shardCache = new Map();

/* ------------------------------------------------------------------ state */
const KEY = 'ht:v1';
const S = Object.assign({ hist: [], liked: {}, later: {}, hidden: {}, aff: { t: {}, c: {} }, autoplay: true },
  JSON.parse(localStorage.getItem(KEY) || '{}'));
const save = () => localStorage.setItem(KEY, JSON.stringify(S));
const watched = () => new Set(S.hist.map(h => h[0]));

function bump(v, w) {
  for (const t of v.tp) S.aff.t[t] = (S.aff.t[t] || 0) + w;
  S.aff.c[v.c] = (S.aff.c[v.c] || 0) + w * 0.8;
}
function onWatch(v) {
  S.hist = S.hist.filter(h => h[0] !== v.id);
  S.hist.unshift([v.id, Date.now()]);
  S.hist = S.hist.slice(0, 1000);
  // decay old affinities a little so taste can drift
  for (const k of ['t', 'c']) for (const x in S.aff[k]) S.aff[k][x] *= 0.985;
  bump(v, 1);
  save();
}
function toggleLike(v) {
  if (S.liked[v.id]) { delete S.liked[v.id]; bump(v, -3); toast('Removed from Liked'); }
  else { S.liked[v.id] = Date.now(); bump(v, 3); toast('Liked — you will see more like this'); }
  save();
}
function toggleLater(v) {
  if (S.later[v.id]) { delete S.later[v.id]; toast('Removed from Watch later'); }
  else { S.later[v.id] = Date.now(); toast('Saved to Watch later'); }
  save();
}
function hide(v) {
  S.hidden[v.id] = Date.now(); bump(v, -2); save();
  toast('Got it — fewer videos like this');
}

/* ------------------------------------------------------------------ utils */
function fmtNum(n) {
  if (n == null) return '';
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return Math.round(n / 1e3) + 'K';
  return String(n);
}
function fmtDur(s) {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
}
function ago(dateStr) {
  if (!dateStr) return '';
  const y = (Date.now() - new Date(dateStr)) / 3.156e10;
  if (y >= 1) return Math.floor(y) + (Math.floor(y) === 1 ? ' year ago' : ' years ago');
  const mo = Math.floor(y * 12);
  return mo >= 1 ? mo + (mo === 1 ? ' month ago' : ' months ago') : 'recently';
}
const thumb = id => `https://i.ytimg.com/vi/${id}/hq2.jpg`;   // the 50% frame, not the clickbait thumbnail
const thumbErr = `this.onerror=null;this.src=this.src.replace('hq2','hqdefault')`;
function metaLine(v) {
  const parts = [];
  if (v.v != null) parts.push(fmtNum(v.v) + ' views');
  parts.push(v.p ? ago(v.p) : 'on HN since ' + v.f);
  return parts.join(' • ');
}
function rng(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ s >>> 15, 1 | s) + 0x6D2B79F5 | 0, (s ^ s >>> 14) >>> 0) / 4294967296); }
function shuffle(a, r = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function weightedPick(arr, w, r = Math.random) {
  let tot = 0; for (const x of arr) tot += w(x);
  let t = r() * tot;
  for (const x of arr) { t -= w(x); if (t <= 0) return x; }
  return arr[arr.length - 1];
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 2200);
}
async function detail(id) {
  const k = id.charCodeAt(0).toString(16).padStart(2, '0');
  if (!shardCache.has(k)) shardCache.set(k, fetch(`data/v/${encodeURIComponent(k)}.json`).then(r => r.json()).catch(() => ({})));
  return (await shardCache.get(k))[id] || { q: [], r: [] };
}

/* ------------------------------------------------------------------ cards */
function card(v, reason) {
  const w = watched().has(v.id);
  return `<a class="card" href="#/watch/${v.id}" data-id="${v.id}" ${reason ? `title="${esc(reason)}"` : ''}>
    <div class="thumb"><img loading="lazy" src="${thumb(v.id)}" onerror="${thumbErr}" alt="">
      ${v.d ? `<span class="dur">${fmtDur(v.d)}</span>` : ''}
      <span class="hn" title="${v.n} Hacker News users recommended this">▲ ${v.n}</span>
      ${w ? '<span class="watched-bar"></span>' : ''}</div>
    <button class="card-x" data-hide="${v.id}" title="Not interested (x)" aria-label="Not interested">✕</button>
    <div class="info"><h3 class="title">${esc(v.t)}</h3>
      <div class="meta">${esc(v.c)}</div><div class="meta">${metaLine(v)}</div>
      ${reason ? `<div class="reason">${esc(reason)}</div>` : ''}</div></a>`;
}
function miniCard(v) {
  return `<a class="mini-card" href="#/watch/${v.id}" data-id="${v.id}">
    <div class="thumb"><img loading="lazy" src="${thumb(v.id)}" onerror="${thumbErr}" alt="">${v.d ? `<span class="dur">${fmtDur(v.d)}</span>` : ''}</div>
    <div><h4 class="title">${esc(v.t)}</h4><div class="meta">${esc(v.c)}</div>
    <div class="meta">▲ ${v.n} HN${v.v != null ? ' • ' + fmtNum(v.v) + ' views' : ''}</div></div></a>`;
}

/* infinite list: items = [{v, reason}] */
function renderGrid(target, items, { page = 36 } = {}) {
  let shown = 0;
  target.innerHTML = '<div class="grid"></div><div class="sentinel"></div>';
  const grid = $('.grid', target), sent = $('.sentinel', target);
  const more = () => {
    const next = items.slice(shown, shown + page);
    grid.insertAdjacentHTML('beforeend', next.map(x => card(x.v, x.reason)).join(''));
    shown += next.length;
    if (shown >= items.length) io.disconnect();
  };
  const io = new IntersectionObserver(es => es.some(e => e.isIntersecting) && more(), { rootMargin: '1200px' });
  if (!items.length) { target.innerHTML = '<div class="empty">Nothing here yet.</div>'; return; }
  more(); io.observe(sent);
  renderGrid.more = more;
}

/* ------------------------------------------------------------------ For You */
const GEM_VIEWS = 100000;
function isGem(v) { return HAS_VIEWS ? (v.v != null && v.v < GEM_VIEWS && v.n >= 2) : (v.n >= 3 && v.sc < 6); }

async function forYou() {
  const seen = watched();
  const pool = V.filter(v => !S.hidden[v.id] && !seen.has(v.id));
  const used = new Set();
  const out = [];
  const r = rng(Date.now());
  const take = (v, reason) => { if (v && !used.has(v.id)) { used.add(v.id); out.push({ v, reason }); return true; } return false; };

  const top = pool.slice(0, 400);
  const gems = pool.filter(isGem);
  const yearAgo = Date.now() / 1000 - 548 * 86400;
  const recent = pool.filter(v => v.l > yearAgo).sort((a, b) => b.l - a.l).slice(0, 300);
  const deep = pool.filter(v => v.n === 2);
  const groups = TOPICS.filter(g => g.topics.length);

  // personal sources
  const affT = S.aff.t, affC = S.aff.c;
  const hasTaste = Object.values(affT).some(x => x > 0.5);
  let personal = [];
  if (hasTaste) {
    personal = pool.map(v => {
      let s = 0; for (const t of v.tp) s += Math.max(affT[t] || 0, -3);
      s += Math.max(affC[v.c] || 0, -3) * 0.7;
      return [v, s + Math.log1p(v.sc) * 0.8 + r() * 1.5];
    }).filter(x => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 500).map(x => x[0]);
  }
  const because = [];
  for (const [id] of S.hist.slice(0, 6)) {
    const src = BY.get(id); if (!src) continue;
    const d = await detail(id);
    for (const rid of d.r.slice(0, 8)) {
      const v = BY.get(rid);
      if (v && !seen.has(rid) && !S.hidden[rid]) because.push([v, `Because you watched “${src.t.slice(0, 48)}”`]);
    }
  }

  const sources = [
    ['classic', hasTaste ? 2 : 4], ['gem', 2.5], ['recent', 2], ['explore', 2], ['deep', 1.2], ['random', 1],
    ...(hasTaste ? [['taste', 5], ['because', because.length ? 3 : 0]] : []),
  ];
  let guard = 0;
  while (out.length < 600 && guard++ < 6000) {
    const [src] = weightedPick(sources, s => s[1], r);
    if (src === 'classic') take(weightedPick(top, v => v.sc * v.sc, r), 'An HN classic');
    else if (src === 'gem' && gems.length) take(gems[Math.floor(r() * gems.length)], HAS_VIEWS ? 'Hidden gem: loved on HN, little-watched on YouTube' : 'Hidden gem');
    else if (src === 'recent' && recent.length) take(recent[Math.floor(Math.pow(r(), 2) * recent.length)], 'Recent on HN');
    else if (src === 'deep' && deep.length) take(deep[Math.floor(r() * deep.length)], 'Deep cut: recommended on HN, rarely surfaced');
    else if (src === 'random') take(pool[Math.floor(r() * pool.length)], 'Random pick');
    else if (src === 'explore') {
      const g = groups[Math.floor(r() * groups.length)];
      const t = g.topics[Math.floor(r() * g.topics.length)];
      const cand = pool.filter(v => v.tp.includes(t.slug)).slice(0, 60);
      if (cand.length) take(weightedPick(cand, v => v.sc, r), 'Explore: ' + g.group);
    } else if (src === 'taste' && personal.length) {
      const v = personal[Math.floor(Math.pow(r(), 1.6) * personal.length)];
      const best = v.tp.slice().sort((a, b) => (affT[b] || 0) - (affT[a] || 0))[0];
      take(v, best && (affT[best] || 0) > 0.5 ? 'More ' + (TL[best] || best) : 'For you');
    } else if (src === 'because' && because.length) {
      const [v, why] = because[Math.floor(r() * because.length)]; take(v, why);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ views */
function setNav(name) {
  document.querySelectorAll('.side a').forEach(a => a.classList.toggle('on', a.dataset.nav === name));
}

async function viewHome() {
  setNav('home');
  const groups = TOPICS.filter(g => g.topics.length);
  app.innerHTML = `<div class="chips">${['All', ...groups.map(g => g.group)].map((g, i) =>
    `<button class="chip ${i ? '' : 'on'}" data-group="${esc(g)}">${esc(g)}</button>`).join('')}</div><div id="feed"></div>`;
  const items = await forYou();
  const feed = $('#feed');
  renderGrid(feed, items);
  app.querySelectorAll('.chip').forEach(ch => ch.onclick = () => {
    app.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === ch));
    const g = ch.dataset.group;
    if (g === 'All') return renderGrid(feed, items);
    const slugs = new Set((TOPICS.find(x => x.group === g)?.topics || []).map(t => t.slug));
    const seen = watched();
    renderGrid(feed, V.filter(v => !S.hidden[v.id] && !seen.has(v.id) && v.tp.some(t => slugs.has(t)))
      .map(v => ({ v, reason: null })));
  });
}

const FILTERS = {
  date: { title: 'Upload date', opts: { year: 'Past year', '2020s': '2020s', '2010s': '2010s', '2000s': '2000s' }, need: 'p' },
  type: { title: 'Type', opts: { talk: 'Talk', lecture: 'Lecture', explainer: 'Explainer', tutorial: 'Tutorial', documentary: 'Documentary', interview: 'Interview', demo: 'Demo', commentary: 'Commentary', comedy: 'Comedy', music: 'Music' } },
  dur: { title: 'Duration', opts: { short: 'Under 4 minutes', medium: '4–20 minutes', long: '20–60 minutes', xlong: 'Over 1 hour' }, need: 'd' },
  feat: { title: 'Features', opts: { gems: 'Hidden gems', evergreen: 'Evergreen only', unwatched: 'Not watched yet' } },
  sort: { title: 'Sort by', opts: { best: 'Best first', recent: 'Recently recommended', date: 'Upload date', old: 'Oldest first', views: 'View count', liked: 'Like ratio', most: 'Most HN recommenders' } },
};
function applyFilters(list, f) {
  const now = Date.now(), seen = watched();
  let out = list.filter(v => !S.hidden[v.id]);
  if (f.date) out = out.filter(v => {
    if (!v.p) return false;
    const y = +v.p.slice(0, 4);
    return f.date === 'year' ? now - new Date(v.p) < 3.156e10 : f.date === '2020s' ? y >= 2020 : f.date === '2010s' ? y >= 2010 && y < 2020 : y < 2010;
  });
  if (f.type) out = out.filter(v => v.ty === f.type);
  if (f.dur) out = out.filter(v => v.d && (f.dur === 'short' ? v.d < 240 : f.dur === 'medium' ? v.d < 1200 && v.d >= 240 : f.dur === 'long' ? v.d >= 1200 && v.d < 3600 : v.d >= 3600));
  if (f.feat === 'gems') out = out.filter(isGem);
  if (f.feat === 'evergreen') out = out.filter(v => v.e);
  if (f.feat === 'unwatched') out = out.filter(v => !seen.has(v.id));
  if (f.topic) out = out.filter(v => v.tp.includes(f.topic));
  const s = f.sort;
  const by = fn => out.sort((a, b) => fn(b) - fn(a));
  if (s === 'recent') by(v => v.l);
  else if (s === 'date') by(v => v.p ? +new Date(v.p) : 0);
  else if (s === 'old') by(v => v.p ? -new Date(v.p) : -Infinity);
  else if (s === 'views') by(v => v.v || 0);
  else if (s === 'liked') by(v => v.v && v.lk ? v.lk / v.v : 0);
  else if (s === 'most') by(v => v.n);
  return out;
}
function filterPanel(base, f, open) {
  const avail = k => !FILTERS[k].need || V.some(v => v[FILTERS[k].need]);
  const sortOk = k => !['date', 'old', 'views', 'liked'].includes(k) || HAS_VIEWS;
  const link = (k, o) => {
    const nf = { ...f };
    if (nf[k] === o || (k === 'sort' && o === 'best')) delete nf[k]; else nf[k] = o;
    const qs = new URLSearchParams(Object.entries(nf).filter(([, x]) => x)).toString();
    return `#/${base}${qs ? '?' + qs : ''}`;
  };
  const active = Object.keys(f).filter(k => k !== 'topic' && f[k]).length;
  return `<button class="filter-btn" id="fbtn"><svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>Filters${active ? ` (${active})` : ''}</button>
  <div class="filters" id="fpanel" ${open ? '' : 'hidden'}>${Object.entries(FILTERS).filter(([k]) => avail(k)).map(([k, F]) =>
    `<div><h4>${F.title}</h4>${Object.entries(F.opts).filter(([o]) => k !== 'sort' || sortOk(o)).map(([o, label]) =>
      `<a href="${link(k, o)}" class="${f[k] === o ? 'on' : (k === 'sort' && !f.sort && o === 'best') ? 'on def' : ''}">${label}</a>`).join('')}</div>`).join('')}</div>`;
}
function viewBrowse(params, base = 'browse', heading = '', list = V) {
  setNav(base === 'browse' ? 'browse' : base === 'longs' ? 'longs' : '');
  const f = Object.fromEntries(params);
  const items = applyFilters(list.slice(), f);
  const open = Object.keys(f).some(k => k !== 'topic') || sessionStorage.getItem('ht:fopen') === '1';
  app.innerHTML = `${heading}${filterPanel(base, f, open)}<p class="sub">${items.length.toLocaleString()} videos</p><div id="feed"></div>`;
  $('#fbtn').onclick = () => { const p = $('#fpanel'); p.hidden = !p.hidden; sessionStorage.setItem('ht:fopen', p.hidden ? '0' : '1'); };
  renderGrid($('#feed'), items.map(v => ({ v })));
}

function viewTopic(slug, params) {
  const label = TL[slug] || slug;
  const list = V.filter(v => v.tp.includes(slug));
  viewBrowse(params, 'c/' + slug, `<h1 class="page">${esc(label)}</h1><p class="sub">${esc(TG[slug] || '')}</p>`, list);
}

function viewCategories() {
  setNav('categories');
  app.innerHTML = `<h1 class="page">Categories</h1><p class="sub">${TOPICS.reduce((a, g) => a + g.topics.length, 0)} topics across ${TOPICS.length} areas</p>` +
    TOPICS.filter(g => g.topics.length).map(g => `<section class="cat-group"><h2>${esc(g.group)}</h2><div class="cat-list">${
      g.topics.sort((a, b) => b.n - a.n).map(t => `<a class="cat" href="#/c/${t.slug}">${esc(t.label)} <span>${t.n}</span></a>`).join('')}</div></section>`).join('');
}

function search(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const res = [];
  for (const v of V) {
    if (S.hidden[v.id]) continue;
    const t = v.t.toLowerCase(), c = v.c.toLowerCase(), g = v.tg.join(' ').toLowerCase(),
      s = '', tp = v.tp.map(x => (TL[x] || '') + ' ' + x).join(' ').toLowerCase();
    let score = 0, all = true;
    for (const w of terms) {
      const hit = (t.includes(w) ? 6 : 0) + (c.includes(w) ? 5 : 0) + (g.includes(w) ? 3 : 0) + (tp.includes(w) ? 2 : 0) + (s.includes(w) ? 1 : 0);
      if (!hit) { all = false; break; }
      score += hit;
    }
    if (all) res.push([v, score + Math.log1p(v.sc)]);
  }
  return res.sort((a, b) => b[1] - a[1]).map(x => x[0]);
}
function viewSearch(q) {
  setNav('');
  $('#q').value = q;
  const items = search(q);
  app.innerHTML = `<h1 class="page">“${esc(q)}”</h1><p class="sub">${items.length} results</p><div id="feed"></div>`;
  renderGrid($('#feed'), items.map(v => ({ v })));
}

function viewList(kind) {
  setNav(kind);
  const map = { liked: ['Liked videos', S.liked], later: ['Watch later', S.later] };
  let ids, title;
  if (kind === 'history') { title = 'Watch history'; ids = S.hist.map(h => h[0]); }
  else { [title] = map[kind]; ids = Object.entries(map[kind][1]).sort((a, b) => b[1] - a[1]).map(x => x[0]); }
  const items = ids.map(id => BY.get(id)).filter(Boolean).map(v => ({ v }));
  app.innerHTML = `<h1 class="page">${title}</h1><p class="sub">${items.length} videos · stored only in this browser</p><div id="feed"></div>`;
  renderGrid($('#feed'), items);
}

function linkify(text, selfId) {
  let out = '', last = 0;
  const re = /https?:\/\/[^\s<>"]+/g;
  let m;
  while ((m = re.exec(text))) {
    out += esc(text.slice(last, m.index));
    let url = m[0].replace(/[.,);:!?]+$/, '');
    re.lastIndex = m.index + url.length;
    const yt = url.match(/(?:v=|youtu\.be\/|embed\/|live\/)([A-Za-z0-9_-]{11})/);
    if (yt && yt[1] === selfId) out += `<a class="self" href="https://www.youtube.com/watch?v=${selfId}" target="_blank" rel="noopener">▶ this video</a>`;
    else if (yt && BY.has(yt[1])) out += `<a href="#/watch/${yt[1]}">▶ ${esc(BY.get(yt[1]).t.slice(0, 50))}</a>`;
    else out += `<a href="${esc(url)}" target="_blank" rel="noopener nofollow">${esc(url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40))}${url.length > 48 ? '…' : ''}</a>`;
    last = re.lastIndex;
  }
  return out + esc(text.slice(last));
}
function avatarColor(name) { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360; return `hsl(${h} 55% 45%)`; }

let player = null, ytReady = null;
function loadYT() {
  if (!ytReady) ytReady = new Promise(res => {
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
    setTimeout(res, 4000); // fall back to a plain iframe if the API is blocked
  });
  return ytReady;
}

let upNext = [];
async function viewWatch(id) {
  setNav('');
  const v = BY.get(id);
  if (!v) { app.innerHTML = '<div class="empty">That video is not in HackerTube.</div>'; return; }
  onWatch(v);
  document.title = v.t + ' — HackerTube';
  const d = await detail(id);
  const seen = watched();
  upNext = d.r.map(r => BY.get(r)).filter(x => x && !S.hidden[x.id]);
  upNext = [...upNext.filter(x => !seen.has(x.id)), ...upNext.filter(x => seen.has(x.id))];
  const years = d.q.length ? [...new Set(d.q.map(q => new Date(q.t * 1000).getFullYear()))].sort() : [v.f];
  const span = years[0] === years[years.length - 1] ? years[0] : `${years[0]}–${years[years.length - 1]}`;
  const strengthLabel = s => s >= 2 ? '<span class="strength s2">Strongly recommends</span>' : s === 1 ? '<span class="strength">Recommends</span>' : '<span class="strength">Mentions</span>';
  app.innerHTML = `<div class="watch"><div>
    <div class="player"><div id="yt"></div></div>
    <h1 class="w-title">${esc(v.t)}</h1>
    <div class="w-row"><div class="w-chan"><b>${esc(v.c)}</b><span>${v.n} HN recommender${v.n === 1 ? '' : 's'} · recommended ${d.th ? `in ${d.th} thread${d.th === 1 ? '' : 's'}, ` : ''}${span}</span></div>
      <div class="actions">
        <button class="btn ${S.liked[id] ? 'on' : ''}" id="likeBtn" title="Like (l)"><svg viewBox="0 0 24 24"><path d="M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.2 2.5L12.5 10H19a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 17.8 20H7"/></svg>Like</button>
        <button class="btn ${S.later[id] ? 'on' : ''}" id="laterBtn" title="Watch later (w)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>Watch later</button>
        <button class="btn" id="hideBtn" title="Not interested (x)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>Not interested</button>
        <button class="btn" id="shareBtn" title="Copy link"><svg viewBox="0 0 24 24"><path d="M14 5l6 6-6 6M20 11H9a5 5 0 0 0-5 5v3"/></svg>Share</button>
        <a class="btn" href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener" title="Open on YouTube (y)"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>YouTube</a>
      </div></div>
    <div class="desc"><div class="m">${[v.v != null ? fmtNum(v.v) + ' views' : '', v.p ? ago(v.p) : '', v.ty !== 'other' ? v.ty : '', v.e ? 'evergreen' : '', v.d ? fmtDur(v.d) : ''].filter(Boolean).join(' · ')}</div>
      ${d.s ? `<p>${esc(d.s)}</p>` : ''}${d.w ? `<p><i>${esc(d.w)}</i></p>` : ''}
      <div class="tagrow">${v.tp.map(t => `<a class="topic" href="#/c/${t}">${esc(TL[t] || t)}</a>`).join('')}
      ${v.tg.map(t => `<a href="#/search/${encodeURIComponent(t)}">#${esc(t.replace(/\s+/g, ''))}</a>`).join('')}</div></div>
    <section class="comments"><h3>${d.q.length} comment${d.q.length === 1 ? '' : 's'} from Hacker News</h3>
      ${d.q.map(q => `<div class="cm"><div class="avatar" style="background:${avatarColor(q.by)}">${esc(q.by[0].toUpperCase())}</div><div>
        <div class="cm-head"><b>@${esc(q.by)}</b><span>${new Date(q.t * 1000).getFullYear()}${q.st ? ` · in “${esc(q.st)}”` : ''}</span></div>
        <div class="cm-body">${linkify(q.x, id)}${q.x.length >= 700 ? '…' : ''}</div>
        <div class="cm-foot">${strengthLabel(q.s)}<a href="https://news.ycombinator.com/item?id=${q.cid}" target="_blank" rel="noopener">View on HN ↗</a></div></div></div>`).join('')}
    </section></div>
    <aside class="upnext"><h3>Up next <label><input type="checkbox" id="autoplay" ${S.autoplay ? 'checked' : ''}> Autoplay</label></h3>
      ${upNext.map(miniCard).join('') || '<p class="sub">No related videos.</p>'}</aside></div>`;

  $('#likeBtn').onclick = e => { toggleLike(v); e.currentTarget.classList.toggle('on', !!S.liked[id]); };
  $('#laterBtn').onclick = e => { toggleLater(v); e.currentTarget.classList.toggle('on', !!S.later[id]); };
  $('#hideBtn').onclick = () => { hide(v); playNext(); };
  $('#shareBtn').onclick = () => navigator.clipboard?.writeText(location.href).then(() => toast('Link copied'));
  $('#autoplay').onchange = e => { S.autoplay = e.target.checked; save(); };
  window.scrollTo(0, 0);

  await loadYT();
  if ($('#yt') === null || location.hash !== '#/watch/' + id) return;
  if (window.YT && YT.Player) {
    player = new YT.Player('yt', {
      videoId: id, host: 'https://www.youtube-nocookie.com',
      playerVars: { autoplay: 1, rel: 0, modestbranding: 1, playsinline: 1, origin: location.origin },
      events: { onStateChange: e => { if (e.data === 0 && S.autoplay) playNext(); } },
    });
  } else {
    $('#yt').outerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  }
}
function playNext() { if (upNext[0]) location.hash = '#/watch/' + upNext[0].id; }
function randomVideo() { const pool = V.filter(v => !S.hidden[v.id]); location.hash = '#/watch/' + pool[Math.floor(Math.random() * pool.length)].id; }

function viewSettings() {
  setNav('settings');
  const nT = Object.entries(S.aff.t).filter(x => x[1] > 0.5).sort((a, b) => b[1] - a[1]).slice(0, 12);
  app.innerHTML = `<div class="prose"><h1 class="page">Settings &amp; data</h1>
    <p>Your history, likes and taste profile live only in this browser (<code>localStorage</code>). There are no accounts and nothing is sent anywhere.</p>
    <div class="stat-row"><div class="stat"><b>${S.hist.length}</b><span>watched</span></div><div class="stat"><b>${Object.keys(S.liked).length}</b><span>liked</span></div>
      <div class="stat"><b>${Object.keys(S.later).length}</b><span>watch later</span></div><div class="stat"><b>${Object.keys(S.hidden).length}</b><span>hidden</span></div></div>
    <h3>What For You thinks you like</h3><p>${nT.length ? nT.map(([t]) => `<a href="#/c/${t}">${esc(TL[t] || t)}</a>`).join(' · ') : 'Nothing yet. Watch and like a few videos.'}</p>
    <h3>Your data</h3>
    <p><button class="btn" id="exp">Export my data</button> <label class="btn">Import <input type="file" id="imp" accept="application/json" hidden></label></p>
    <p><button class="btn" id="resetTaste">Reset recommendations</button> <button class="btn" id="unhide">Unhide hidden videos</button> <button class="btn" id="wipe">Erase everything</button></p>
    <h3>Site data for your agent</h3>
    <p>Download the full HackerTube dataset (every video, its topics, summary and the HN comments that recommended it) and hand it to your coding agent to build your own version: <a class="btn primary" href="data/hackertube-export.json" download>Download dataset (JSON)</a></p></div>`;
  $('#exp').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' }));
    a.download = 'hackertube-my-data.json'; a.click();
  };
  $('#imp').onchange = async e => { try { Object.assign(S, JSON.parse(await e.target.files[0].text())); save(); toast('Imported'); viewSettings(); } catch { toast('Not a valid file'); } };
  $('#resetTaste').onclick = () => { S.aff = { t: {}, c: {} }; save(); toast('Recommendations reset'); viewSettings(); };
  $('#unhide').onclick = () => { S.hidden = {}; save(); toast('Hidden videos restored'); viewSettings(); };
  $('#wipe').onclick = () => { if (confirm('Erase history, likes, watch later and taste profile?')) { localStorage.removeItem(KEY); location.reload(); } };
}

function viewAbout() {
  setNav('about');
  const comments = V.reduce((a, v) => a + v.n, 0);
  const years = V.map(v => v.f);
  app.innerHTML = `<div class="prose"><h1 class="page">About HackerTube</h1>
    <p>YouTube's front page is tuned for the median viewer. HackerTube has a single rule: every video here was recommended by Hacker News commenters, in conversations from ${Math.min(...years)} to ${Math.max(...years)}.</p>
    <div class="stat-row"><div class="stat"><b>${V.length.toLocaleString()}</b><span>videos</span></div><div class="stat"><b>${comments.toLocaleString()}</b><span>HN recommendations</span></div>
      <div class="stat"><b>${TOPICS.reduce((a, g) => a + g.topics.length, 0)}</b><span>topics</span></div></div>
    <h3>How it is made</h3>
    <ol><li>Every HN comment linking to YouTube is fetched from the public HN search API.</li>
      <li>Self-promotion, spam and passing citations are filtered out; each video is scored by how many <i>different</i> people recommended it.</li>
      <li>Claude reads each video with its HN comments, keeps only genuine recommendations, and writes the summary, type and topics.</li>
      <li>Thumbnails are the frame from the middle of the video, not the uploader's clickbait thumbnail.</li></ol>
    <h3>For You without an account</h3>
    <p>Recommendations are computed in your browser from what you watch, like and hide, mixed with HN classics, hidden gems and random exploration. Nothing leaves this device.</p>
    <p>Inspired by <a href="https://karpathy.bearblog.dev/hacker-tube/" target="_blank" rel="noopener">Andrej Karpathy's HackerTube post</a>. The full dataset is on the <a href="#/settings">Settings &amp; data</a> page.</p>
    <p>Press <kbd>?</kbd> for keyboard shortcuts.</p></div>`;
}

/* ------------------------------------------------------------------ router */
async function route() {
  const h = decodeURIComponent(location.hash.slice(2) || '');
  const [path, qs] = h.split('?');
  const params = new URLSearchParams(qs || '');
  const [a, ...rest] = path.split('/');
  sel = -1;
  if (player) { try { player.destroy(); } catch { } player = null; }
  if (a !== 'watch') document.title = 'HackerTube — videos Hacker News recommends';
  document.body.classList.remove('open');
  if (a === 'watch') return viewWatch(rest[0]);
  if (a === 'browse') return viewBrowse(params);
  if (a === 'longs') return viewBrowse(params, 'longs', '<h1 class="page">Longs</h1><p class="sub">Talks, lectures and documentaries over 20 minutes. Settle in.</p>', V.filter(v => !v.d || v.d >= 1200).filter(v => v.d || ['talk', 'lecture', 'documentary', 'interview'].includes(v.ty)));
  if (a === 'c') return viewTopic(rest[0], params);
  if (a === 'categories') return viewCategories();
  if (a === 'search') return viewSearch(rest.join('/'));
  if (['liked', 'history', 'later'].includes(a)) return viewList(a);
  if (a === 'settings') return viewSettings();
  if (a === 'about') return viewAbout();
  return viewHome();
}

/* ------------------------------------------------------------------ keyboard */
let sel = -1, gPending = false;
function cards() { return [...app.querySelectorAll('.card, .mini-card')]; }
function select(i) {
  const cs = cards(); if (!cs.length) return;
  sel = Math.max(0, Math.min(cs.length - 1, i));
  cs.forEach((c, j) => c.classList.toggle('sel', j === sel));
  cs[sel].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (sel > cs.length - 8 && renderGrid.more) renderGrid.more();
}
function cols() {
  const cs = cards(); if (cs.length < 2) return 1;
  const top = cs[0].getBoundingClientRect().top; let n = 0;
  for (const c of cs) { if (Math.abs(c.getBoundingClientRect().top - top) < 5) n++; else break; }
  return Math.max(1, n);
}
function current() {
  const m = location.hash.match(/^#\/watch\/([\w-]{11})/);
  const cs = cards();
  if (sel >= 0 && cs[sel]) return BY.get(cs[sel].dataset.id);
  return m ? BY.get(m[1]) : null;
}
function toggleTheme() {
  const dark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('ht:theme', dark ? 'dark' : 'light');
}
document.addEventListener('keydown', e => {
  const t = e.target;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (t.matches('input, textarea, select')) { if (e.key === 'Escape') t.blur(); return; }
  const help = $('#help');
  if (!help.hidden) { if (e.key === 'Escape' || e.key === '?') help.hidden = true; return; }
  if (gPending) {
    gPending = false;
    const dest = { h: '#/', b: '#/browse', c: '#/categories', l: '#/liked', y: '#/history', w: '#/later', s: '#/settings' }[e.key];
    if (dest) { location.hash = dest; e.preventDefault(); }
    return;
  }
  const k = e.key;
  const onWatchPage = location.hash.startsWith('#/watch/');
  if (k === '/') { e.preventDefault(); $('#q').focus(); $('#q').select(); }
  else if (k === '?') help.hidden = false;
  else if (k === 'g') gPending = true;
  else if (k === 'j' || k === 'ArrowDown' && sel >= 0) { e.preventDefault(); select(sel < 0 ? 0 : sel + (onWatchPage ? 1 : cols())); }
  else if (k === 'k' || k === 'ArrowUp' && sel >= 0) { e.preventDefault(); select(sel - (onWatchPage ? 1 : cols())); }
  else if (k === 'ArrowRight' && sel >= 0 && !onWatchPage) { e.preventDefault(); select(sel + 1); }
  else if (k === 'ArrowLeft' && sel >= 0 && !onWatchPage) { e.preventDefault(); select(sel - 1); }
  else if (k === 'Enter' && sel >= 0) { const c = cards()[sel]; if (c) location.hash = c.getAttribute('href'); }
  else if (k === 'Escape') { if (sel >= 0) { sel = -1; cards().forEach(c => c.classList.remove('sel')); } else history.back(); }
  else if (k === 'n' && onWatchPage) playNext();
  else if (k === 'r') randomVideo();
  else if (k === 'd') toggleTheme();
  else if (k === 'l') { const v = current(); if (v) { toggleLike(v); $('#likeBtn')?.classList.toggle('on', !!S.liked[v.id]); } }
  else if (k === 'w') { const v = current(); if (v) { toggleLater(v); $('#laterBtn')?.classList.toggle('on', !!S.later[v.id]); } }
  else if (k === 'y') { const v = current(); if (v) window.open('https://www.youtube.com/watch?v=' + v.id, '_blank', 'noopener'); }
  else if (k === 'x') {
    const v = current(); if (!v) return;
    hide(v);
    if (onWatchPage && sel < 0) playNext();
    else { const c = cards()[sel]; c?.remove(); select(sel); }
  }
});

/* ------------------------------------------------------------------ boot */
app.addEventListener('click', e => {
  const x = e.target.closest('[data-hide]');
  if (x) { e.preventDefault(); e.stopPropagation(); const v = BY.get(x.dataset.hide); if (v) { hide(v); x.closest('.card').remove(); } }
});
$('#searchForm').onsubmit = e => { e.preventDefault(); const q = $('#q').value.trim(); if (q) location.hash = '#/search/' + encodeURIComponent(q); $('#q').blur(); };
$('#themeBtn').onclick = toggleTheme;
$('#helpBtn').onclick = () => $('#help').hidden = false;
$('#helpClose').onclick = () => $('#help').hidden = true;
$('#help').onclick = e => { if (e.target.id === 'help') e.currentTarget.hidden = true; };
$('#menuBtn').onclick = () => {
  if (innerWidth <= 900) document.body.classList.toggle('open');
  else { document.body.classList.toggle('mini'); localStorage.setItem('ht:mini', document.body.classList.contains('mini') ? '1' : '0'); }
};
$('#scrim').onclick = () => document.body.classList.remove('open');
if (localStorage.getItem('ht:mini') === '1') document.body.classList.add('mini');
window.addEventListener('hashchange', route);

Promise.all([fetch('data/videos.json').then(r => r.json()), fetch('data/topics.json').then(r => r.json())]).then(([vids, topics]) => {
  V = vids; BY = new Map(V.map(v => [v.id, v])); TOPICS = topics;
  for (const g of TOPICS) for (const t of g.topics) { TL[t.slug] = t.label; TG[t.slug] = g.group; }
  HAS_VIEWS = V.some(v => v.v != null);
  $('#sideFoot').textContent = `${V.length.toLocaleString()} videos recommended on Hacker News`;
  route();
}).catch(err => { app.innerHTML = `<div class="empty">Could not load data: ${esc(err.message)}. Serve this folder over HTTP (e.g. <code>python3 -m http.server</code>).</div>`; });
