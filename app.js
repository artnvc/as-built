// Screens for the on-site checklist. All the rules live in core.js.
import * as c from './core.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, x => `&#${x.charCodeAt(0)};`);
const KEY = 'asbuilt.v2.', FLOOR = KEY + 'floor.';
const RATES = ['', 'Eyeballed or guessed', 'Rough, something was in the way', 'Decent, a small doubt', 'Good, clean reading', 'Nailed it, clear shot end to end'];
const HINT = {
  wall: 'Plaster to plaster, above the baseboard.',
  diagonal: 'Straight across the room, same height at both ends.',
  corner: 'Straight across, same height at both ends.',
  opening: 'Inside edge to inside edge. Leave out the trim.',
  thickness: 'Plaster to plaster through the doorway. Leave out the trim.',
  ext_thickness: 'Inside plaster to outside face, through the opening.',
  through: 'Shoot through the open doorway to the far wall of the next room.',
  front: 'Side wall to side wall, just clear of the bump.',
  overall: 'Outside of the house, end to end.',
};
const FRACTIONS = [2, 4, 6, 8, 10, 12, 14];
const emptyEntry = box => ({ ft: '', inch: '', six: 0, box, rating: null, tries: [] });

// ---- saving: every tap is written to the phone right away ----
let ui = { screen: 'home' }, state = null, stuck = false, offline = 'checking', update = null, dialog = null, flash = '';
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
function put(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); stuck = false; } catch (e) { stuck = true; }
}
const saveFloor = () => put(FLOOR + state.uid, state);
const saveUi = () => put(KEY + 'ui', ui);
function floors() {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i), f = k.startsWith(FLOOR) && read(k);
    if (f) out.push(f);
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}
function go(screen, more = {}) {
  ui = { screen, uid: state && state.uid, room: ui.room, ...more };
  saveUi(); render(); window.scrollTo(0, 0);
}

// ---- small pieces ----
const btn = (act, text, cls = '', extra = '') => `<button type="button" class="${cls}" data-act="${act}" ${extra}>${text}</button>`;
const head = (title, back, right = '') => `<header>${back ? btn(back, 'Back') : ''}<h1>${esc(title)}</h1><span class="n">${right}</span></header>`
  + (stuck ? '<div class="stuck" role="alert">This phone is not saving. Send your numbers to the laptop now, before closing.</div>' : '');
const foot = html => `<div class="foot"><div>${html}</div></div>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const roomName = r => (r ? state.rooms[r].name : 'Outside');
const roomIds = () => Object.keys(state.rooms).sort((a, b) => state.rooms[a].order - state.rooms[b].order);
const places = () => (c.liveShots(state, null).length ? [null] : []).concat(roomIds());
const countText = ([now, maybe]) => `${plural(now, 'shot')}${maybe ? `<span class="small">, up to ${maybe} more only if something looks off</span>` : ''}`;

// A little map of the room with the current shot marked.
function plan(rooms, shot, cls = '') {
  const show = rooms.length ? rooms : roomIds(), pts = [], P = id => state.points[id].xy, y = p => -p[1];
  let walls = '', holes = '';
  const nums = [];
  for (const r of show) for (const [i, sid] of state.rooms[r].segs.entries()) {
    const s = state.segments[sid];
    if (s.missing) continue;
    const a = P(s.from), b = P(s.to);
    pts.push(a, b);
    if (!shot && rooms.length) nums.push([i + 1, a, b]);
    if (s.mid) {
      const m = P(s.mid), q = [2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2];
      pts.push(m);
      walls += `<path class="w" d="M${a[0]} ${y(a)}Q${q[0]} ${y(q)} ${b[0]} ${y(b)}"/>`;
    } else walls += `<path class="w" d="M${a[0]} ${y(a)}L${b[0]} ${y(b)}"/>`;
  }
  const seg = (cls, a, b) => `<path class="${cls}" d="M${a[0]} ${y(a)}L${b[0]} ${y(b)}"/>`;
  for (const o of Object.values(state.openings)) if (!o.missing) for (const d of o.sides) if (show.includes(d.room)) holes += seg('o', P(d.a), P(d.b));
  let mark = '';
  const line = shot && shot.line;
  if (line) pts.push(...line);
  if (!pts.length) return '';
  const xs = pts.map(p => p[0]), ys = pts.map(y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const r = Math.max(w / 340, h / 120) * 5, m = r * 1.6;
  if (line) mark = seg('s', ...line) + line.map(p => `<circle cx="${p[0]}" cy="${y(p)}" r="${r}"/>`).join('');
  for (const [n, a, b] of nums) {  // wall numbers, just inside each wall
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), k = r * 2.4 / len;
    mark += `<text x="${(a[0] + b[0]) / 2 - (b[1] - a[1]) * k}" y="${-((a[1] + b[1]) / 2 + (b[0] - a[0]) * k)}" font-size="${r * 3.1}">${n}</text>`;
  }
  return `<svg class="plan ${cls}" viewBox="${x0 - m} ${y0 - m} ${w + 2 * m} ${h + 2 * m}" role="img" aria-label="Plan of ${esc(show.map(roomName).join(' and '))}">${walls}${holes}${mark}</svg>`;
}

const TAGS = { drawing_off: ['warn', 'Drawing looks wrong'], kept_miss: ['bad', 'Far off, not re-checked'], picked: ['warn', "Readings didn't agree"], skipped: ['small', 'Skipped'] };
function shotRow(id, results, room) {
  const s = c.getShot(state, id), r = results[id];
  const bits = [];
  if (r) {
    if (TAGS[r.status]) bits.push(`<span class="${TAGS[r.status][0]}">${TAGS[r.status][1]}</span>`);
    if (r.rating) bits.push(`Sure ${r.rating} of 5`);
    if (s.expected_in != null && r.value_in != null && s.kind !== 'bow') bits.push(`<span class="nb">Drawing ${c.fmt(s.expected_in)}</span>`);
  } else if (s.when.length && s.why) bits.push(`Extra: ${esc(s.why)}`);
  return `<li><button type="button" class="${r ? '' : 'todo'}" data-act="open" data-id="${esc(id)}" data-room="${esc(room || '')}"><span>${esc(s.label)}</span>
    <b>${r ? (r.value_in == null ? '-' : c.fmt(r.value_in)) : ''}</b>${bits.length ? `<span class="sub">${bits.join(' &nbsp; ')}</span>` : ''}</button></li>`;
}

// ---- screens ----
const screens = {
  home() {
    const fs = floors();
    const off = { ready: '<p class="good"><b>Ready to use with no signal.</b></p>', checking: '<p class="small">Saving the app for offline use...</p>', no: '<p class="bad">Offline use is not set up yet. Open this once with a signal.</p>' }[offline];
    return head('As-Built') + `<main>${off}
      ${update ? `<div class="alert ok"><h3>A new version is ready</h3>${btn('update', 'Update now', 'main wide')}</div>` : ''}
      ${fs.length ? `<h2>Your floors</h2><ul class="list">${fs.map(f => `<li><button type="button" data-act="floor" data-id="${esc(f.uid)}"><span>${esc(f.name)}</span><b>${Object.keys(f.results).length ? plural(Object.keys(f.results).length, 'reading') : ''}</b>
        ${c.notSentBack(f).length ? `<span class="sub warn">${plural(c.notSentBack(f).length, 'reading')} not confirmed by the laptop</span>` : ''}</button></li>`).join('')}</ul>` : '<h2>No floors yet</h2><p>Load the file your laptop made, or try the sample.</p>'}
      <label class="btn main wide">Load a floor file<input type="file" id="file" accept=".json,application/json"></label>
      ${btn('sample', 'Try the sample floor', 'wide')}</main>`;
  },

  floor() {
    const results = c.currentResults(state), unsent = c.notSentBack(state).length;
    return head(state.name, 'home') + `<main>${note()}
      ${plan([], null)}
      <ul class="list">${places().map(r => {
        const n = c.shotCount(state, r, results), did = c.visibleShots(state, r, results).filter(m => m in results).length;
        return `<li><button type="button" class="${n[0] ? 'todo' : ''}" data-act="room" data-id="${esc(r || '')}"><span>${esc(roomName(r))}</span><b class="${n[0] ? '' : 'good'}">${n[0] ? (did ? `${n[0]} left` : plural(n[0], 'shot')) : 'Done'}</b>
          <span class="sub">${did ? `${did} measured` : ''}${did && n[0] && n[1] ? ', ' : ''}${n[0] && n[1] ? `up to ${n[1]} more if something looks off` : ''}</span></button></li>`;
      }).join('')}</ul>
      <div class="stack">${btn('list', 'Everything measured')}${btn('send', 'Send to laptop', 'main')}</div>
      <p class="small">${unsent ? `${plural(unsent, 'reading')} not confirmed by the laptop yet. They stay on this phone either way.` : 'The laptop has everything.'}${state.shared ? ` Last sent ${esc(new Date(state.shared).toLocaleString())}.` : ''}</p>
      <div class="two">${btn('settings', 'Settings')}${btn('remove', 'Remove floor')}</div>
      <p class="small">Floor file version ${esc(state.version)}</p></main>`;
  },

  room() {
    const r = ui.room || null, results = c.currentResults(state), n = c.shotCount(state, r, results), shots = c.visibleShots(state, r, results);
    const did = shots.filter(m => m in results).length, done = !n[0] && shots.length;
    return head(roomName(r), 'floor') + `<main>${note()}
      ${done ? summary(r, results) : `<p class="big">${n[0]}</p><p>${did ? `${n[0] === 1 ? 'shot' : 'shots'} left. ${did} done.` : countText(n).replace(/^\d+ /, '')}</p>`}
      ${plan(r ? [r] : [], null)}
      <ul class="list">${shots.map(m => shotRow(m, results, r)).join('')}</ul>
      ${btn('add', 'Add a shot', 'wide')}</main>`
      + foot(done ? btn('send', 'Back up now', next(r) !== undefined ? '' : 'main') + (next(r) !== undefined ? btn('nextroom', `Next: ${esc(roomName(next(r)))}`, 'main') : btn('floor', 'All rooms'))
        : btn('start', did ? 'Keep going' : 'Start', 'main'));
  },

  shot() {
    const id = ui.shot, s = c.getShot(state, id), results = c.currentResults(state), r = results[id], e = draft(id), room = ui.room || null;
    const all = c.visibleShots(state, room, results), at = all.indexOf(id) + 1;
    const pick = ui.pick && e.tries.length > 1, again = e.tries.length > 0, exp = s.expected_in;
    const last = again && e.tries[e.tries.length - 1].value;
    const seg = s.kind === 'wall' && Object.values(state.shots).find(x => x.kind === 'bow' && x.seg === s.seg && x.when.length && !x.retired);
    let alert = '';
    const told = !!flash;
    if (pick) {
      alert = `<div class="alert"><h3>Your readings don't agree</h3><p>Measure again, or pick one:</p>
        <div class="two">${e.tries.map((t, i) => btn('pick', c.fmt(t.value), '', `data-i="${i}"`)).join('')}</div></div>`;
    } else if (again) {
      alert = `<div class="alert"><h3>That's ${c.fmt(Math.abs(last - exp))} ${last > exp ? 'more' : 'less'} than ${s.kind === 'bow' ? 'a straight wall' : 'the drawing'}</h3>
        <p>You read <b>${c.fmt(last)}</b>. Measure it once more. Same number again means it's kept.</p>${btn('keep', `Keep ${c.fmt(last)} without re-checking`, 'plain')}</div>`;
    }
    const box = (k, v, u) => btn('box', `${v || '<span class="empty">0</span>'}<small>${u}</small>`, '', `data-box="${k}" aria-pressed="${e.box === k}" aria-label="${u} ${v || 0}"`);
    const key = k => btn('key', k === 'del' ? '&#9003;' : k, '', `data-k="${k}" ${k === 'del' ? 'aria-label="Delete"' : ''}`);
    const pads = e.box === 'six'
      ? `<div class="pad3 fr">${FRACTIONS.map(f => btn('frac', c.fmt(f / 16).replace('"', ''), (e.six & 14) === f ? 'on' : '', `data-f="${f}"`)).join('')}${btn('sixteenth', '+1/16', e.six & 1 ? 'on' : '', `aria-pressed="${!!(e.six & 1)}"`)}</div>`
      : `<div class="pad3">${['1', '2', '3', '4', '5', '6', '7', '8', '9', e.box === 'inch' ? '.' : 'in', '0', 'del'].map(k => (k === 'in' ? btn('box', 'to in', '', 'data-box="inch"') : key(k))).join('')}</div>`;
    return head(roomName(room), '', `${at} of ${all.length}`) + `<main>${note()}
      <h2>${esc(s.label)}</h2><p class="small">${hint(s)}</p>
      ${alert || plan(s.rooms, s, told ? 'low' : '')}
      <div class="expect"><span>${s.kind === 'bow' ? 'A straight wall reads' : 'Old drawing says'}</span><b>${exp != null ? c.fmt(exp) : '<span class="small">no number</span>'}</b></div>
      ${r && !again ? `<div class="expect"><span>You saved</span><b>${r.value_in == null ? 'Skipped' : c.fmt(r.value_in)}</b></div>` : ''}
      <div class="boxes" role="group" aria-label="${again ? 'Measure again' : 'Your number'}">${box('ft', e.ft, 'ft')}${box('inch', e.inch, 'in')}${box('six', e.six ? c.fmt(e.six / 16).replace('"', '') : '', 'frac')}</div>
      ${pads}
      <div class="ratelab">${e.rating ? `Sure ${e.rating}: ${RATES[e.rating]}` : 'How sure are you? 1 is a guess, 5 is nailed it.'}</div>
      <div class="rate" role="group" aria-label="How sure are you, 1 to 5">${[1, 2, 3, 4, 5].map(n => btn('rate', n, '', `data-n="${n}" aria-pressed="${e.rating === n}"`)).join('')}</div>
      <p id="err" role="alert">${esc(ui.err || '')}</p>
      <div class="two">${btn('skip', "Can't measure, skip", 'plain')}${seg ? btn('bowed', c.flagged(state, s.seg) ? 'Marked as bowed (undo)' : 'This wall looks bowed', 'plain') : ''}</div></main>`
      + foot(btn('back', 'Back') + btn('save', r && ui.from === 'list' ? 'Save fix' : 'Save, next', 'main'));
  },

  list() {
    const results = c.currentResults(state);
    const body = places().map(r => {
      const did = c.visibleShots(state, r, results).filter(m => m in results);
      return did.length ? `<h3>${esc(roomName(r))}</h3><ul class="list">${did.map(m => shotRow(m, results, r)).join('')}</ul>` : '';
    }).join('');
    return head('Everything measured', 'floor') + `<main>${note()}<p class="small">Tap one to fix it.</p>${body || '<p>Nothing measured yet.</p>'}</main>`;
  },

  settings() {
    const opt = (key, list) => list.map(v => `<option value="${v}" ${c.setting(state, key) === v ? 'selected' : ''}>${c.fmt(v)}</option>`).join('');
    const with_ = (key, list) => [...new Set([...list, c.setting(state, key)])].sort((a, b) => a - b);
    const gaps = Object.values(state.results).map(r => r.gap_in).filter(g => g != null).sort((a, b) => a - b);
    return head('Settings', 'floor') + `<main>${note()}
      <div class="card"><label for="set-match_in">Two readings match if they're within</label><select id="set-match_in">${opt('match_in', with_('match_in', [0.125, 0.25, 0.375, 0.5, 0.75, 1]))}</select>
      <p class="small">${gaps.length ? `So far you've measured ${plural(gaps.length, 'thing')} more than once. The repeats were typically ${c.fmt(gaps[Math.floor(gaps.length / 2)])} apart.` : 'Loosen this if old plaster keeps giving slightly different numbers.'}</p></div>
      <div class="card"><label for="set-miss_in">Ask me to measure again when I'm off by more than</label><select id="set-miss_in">${opt('miss_in', with_('miss_in', [0.5, 1, 2, 3, 6]))}</select></div>
      <p class="small">Changes apply from now on. Numbers you already saved don't change.</p></main>`;
  },

  add() {
    return head('Add a shot', 'room') + `<main><h2>${esc(roomName(ui.room))}</h2><p>For something the list missed. You'll place it in the model later.</p>
      <label for="newname">What are you measuring?</label><input type="text" id="newname" maxlength="80" autocomplete="off" placeholder="Like: closet depth"><p id="err" role="alert">${esc(ui.err || '')}</p></main>`
      + foot(btn('room', 'Cancel') + btn('addgo', 'Add and measure', 'main'));
  },
};

// What to do, and which end to start from when you face the wall.
function hint(s) {
  const face = 'as you face the wall';
  if (s.kind === 'offset') return `From the corner on your <b>${c.hand(state, s.seg, s.from)}</b>, ${face}, to the inside edge of the opening, not the trim.`;
  if (s.kind === 'depth') return `Pull a string straight between the two ends of the curve. Measure from the string to the wall, ${s.at === 0.5 ? 'at the middle' : `a quarter of the way from the <b>${s.at < 0.5 ? 'right' : 'left'}</b> end, ${face}`}.`;
  return bowHint(s) || HINT[s.kind] || '';
}
function bowHint(s) {
  if (s.kind !== 'bow') return '';
  const len = state.shots[Object.keys(state.shots).find(m => state.shots[m].key === 'wall:' + s.seg)].expected_in;
  const where = s.at === 0.5 ? 'at the middle' : len ? `about ${c.fmt(Math.round(len * s.at))} from the right end, as you face the wall` : `about ${Math.round(s.at * 100)}% of the way from the right end, as you face the wall`;
  return `Pull a string corner to corner, held 2" off the wall at both ends. Measure wall to string ${where}.`;
}
function note() {
  const t = flash; flash = '';
  return t ? `<div class="alert ok told" role="status"><p>${esc(t)}</p></div>` : '';
}
function summary(r, results) {
  const bad = c.troubles(state, r, results), names = ids => ids.map(i => c.getShot(state, i).label.split(',')[0]).join(' + ');
  const low = c.visibleShots(state, r, results).filter(m => results[m] && results[m].rating && results[m].rating <= 2).length;
  return `<h2>${esc(roomName(r))} is done</h2>` + (bad.length ? bad.map(b => `<div class="alert"><h3>${b.kind === 'leaning' ? 'The corners are not square' : "Walls don't add up"}</h3>
      <p>${b.kind === 'leaning' ? `The diagonal is ${c.fmt(b.gap)} away from a square room. That can be real in an old house.` : `${esc(names(b.a))} and ${esc(names(b.b))} differ by <span class="nb">${c.fmt(b.gap)}</span>. If that looks wrong, tap one below and measure it again.`}</p></div>`).join('')
    : r ? '<p class="good"><b>No problems found.</b></p>' : '')
    + (low ? `<p>${plural(low, 'number')} rated 1 or 2. Worth another try if you can.</p>` : '') + '<p class="small">Back up before you move on.</p>';
}
// The next place with shots left, or undefined when the floor is finished.
function next(r) {
  const p = places(), i = p.indexOf(r);
  return [...p.slice(i + 1), ...p.slice(0, i)].find(x => c.shotsToAsk(state, x).length);
}

// ---- entry ----
function firstBox(id) {
  const s = c.getShot(state, id);
  return ['thickness', 'ext_thickness', 'bow', 'depth'].includes(s.kind) || (s.expected_in != null && s.expected_in < 12) ? 'inch' : 'ft';
}
function draft(id) { return (state.drafts[id] = state.drafts[id] || emptyEntry(firstBox(id))); }
function openShot(id, room, from) { go('shot', { shot: id, room, from }); }
function advance(id) {
  const room = ui.room || null, ask = c.shotsToAsk(state, room);
  if (ui.from === 'list') return go('list');
  if (!ask.length) return go('room', { room });
  const all = c.visibleShots(state, room), at = all.indexOf(id);
  openShot(ask.find(m => all.indexOf(m) > at) || ask[0], room, 'room');
}
function accept(id, result, tries) {
  const room = ui.room || null, before = c.shotsToAsk(state, room);
  c.addResult(state, id, result, tries);
  delete state.drafts[id];
  saveFloor();
  const extra = c.shotsToAsk(state, room).filter(m => !before.includes(m)).map(m => c.getShot(state, m));
  const say = [];
  if (result.status === 'drawing_off') say.push(`Kept ${c.fmt(result.value)}. Readings matched, so the drawing is probably wrong.`);
  if (extra.length) say.push(`Added ${plural(extra.length, 'shot')} to double-check this room.`);
  flash = say.join(' ');
  advance(id);
}
function fail(text) { ui.err = text; render(); }

const actions = {
  home() { state = null; go('home'); },
  floor(d) { if (d.id) state = read(FLOOR + d.id); if (!state) return go('home'); go('floor'); },
  room(d) { go('room', { room: 'id' in d ? d.id || null : ui.room }); },
  nextroom() { go('room', { room: next(ui.room || null) }); },
  list() { go('list'); },
  settings() { go('settings'); },
  add() { go('add'); },
  addgo() {
    const label = $('newname').value.trim();
    if (!label) return fail('Give it a name first.');
    const id = 'T-' + c.uid();
    state.temp_shots[id] = { id, label, room: ui.room || null };
    saveFloor(); openShot(id, ui.room, 'room');
  },
  start() { openShot(c.shotsToAsk(state, ui.room || null)[0], ui.room, 'room'); },
  open(d) { openShot(d.id, d.room || null, ui.screen === 'list' ? 'list' : 'room'); },
  back() {
    const e = state.drafts[ui.shot], room = ui.room || null;
    if (e && e.tries.length) {  // step back out of a re-measure, with the last number still there to fix
      const t = e.tries.pop(), n = Math.round((t.value % 12) * 1e4) / 1e4, whole = Math.floor(t.value / 12);
      state.drafts[ui.shot] = { ...emptyEntry('ft'), ft: whole ? String(whole) : '', inch: String(n), rating: t.rating, tries: e.tries };
      ui.pick = e.tries.length > 1; ui.err = '';
      saveFloor(); saveUi(); return render();
    }
    if (ui.from === 'list') return go('list');
    const all = c.visibleShots(state, room), i = all.indexOf(ui.shot);
    if (i > 0) openShot(all[i - 1], room, 'room'); else go('room', { room });
  },
  box(d) { draft(ui.shot).box = d.box; saveFloor(); render(); },
  key(d) {
    const e = draft(ui.shot);
    if (e.box === 'six') { if (d.k === 'del') e.six = 0; } else {
      const v = e[e.box];
      if (d.k === 'del') e[e.box] = v.slice(0, -1);
      else if (d.k === '.' ? e.box === 'inch' && !v.includes('.') : v.replace('.', '').length < 6) e[e.box] = (v === '0' && d.k !== '.' ? '' : v) + d.k;
      if (e[e.box].includes('.')) e.six = 0;
    }
    ui.err = ''; saveFloor(); render();
  },
  frac(d) { const e = draft(ui.shot), f = +d.f; e.inch = e.inch.split('.')[0]; e.six = ((e.six & 14) === f ? 0 : f) | (e.six & 1); saveFloor(); render(); },
  sixteenth() { const e = draft(ui.shot); e.inch = e.inch.split('.')[0]; e.six ^= 1; saveFloor(); render(); },
  rate(d) { draft(ui.shot).rating = +d.n; ui.err = ''; saveFloor(); render(); },
  save() {
    const id = ui.shot, e = draft(id), s = c.getShot(state, id), n = c.readEntry(e);
    if (n.error) return fail(n.error);
    if (n.value === 0 && !['bow', 'depth'].includes(s.kind)) return fail("That's zero. Type the number, or skip this one.");
    if (!e.rating) return fail('Tap how sure you are, 1 to 5.');
    const tries = [...e.tries, c.addReading(state, id, n.value, e.rating)];
    const what = c.decide(tries, s.expected_in, c.setting(state, 'match_in'), c.setting(state, 'miss_in'));
    if (what.accept) return accept(id, what.accept, tries);
    state.drafts[id] = { ...emptyEntry(firstBox(id)), tries };
    ui.pick = what.ask === 'pick'; ui.err = '';
    saveFloor(); saveUi(); render(); window.scrollTo(0, 0);
  },
  keep() { const { tries } = draft(ui.shot), t = tries[tries.length - 1]; accept(ui.shot, { ...t, status: 'kept_miss' }, tries); },
  pick(d) { const { tries } = draft(ui.shot); accept(ui.shot, { ...tries[+d.i], status: 'picked' }, tries); },
  skip() { accept(ui.shot, { value: null, rating: null, status: 'skipped' }, draft(ui.shot).tries); },
  bowed() {
    const seg = c.getShot(state, ui.shot).seg, on = !c.flagged(state, seg);
    c.setFlag(state, seg, on); saveFloor();
    flash = on ? 'Added a bow check for this wall.' : 'Took the bow check off this wall.';
    render();
  },
  async sample() {
    try { load(await (await fetch('sample.json')).json()); } catch (e) { ask('The sample would not load', e.message); }
  },
  async send() {
    const name = c.fileName(state), file = new File([JSON.stringify(c.toLaptop(state))], name, { type: 'application/json' });
    let sent = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); sent = true; } catch (e) { if (e.name === 'AbortError') return; }
    }
    if (!sent) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    state.shared = Date.now(); saveFloor();
    flash = `Sent ${name}. Everything is still on this phone too.`;
    render();
  },
  remove() {
    const n = c.notSentBack(state).length;
    ask(`Remove ${state.name}?`, n ? `${plural(n, 'reading')} on this phone ${n === 1 ? 'has' : 'have'} not been confirmed by the laptop and would be lost for good.` : 'The laptop has every reading. This only clears it from the phone.',
      'Remove', () => { localStorage.removeItem(FLOOR + state.uid); actions.home(); });
  },
  update() { update.postMessage('update'); },
  no() { dialog = null; render(); },
  yes() { const f = dialog.yes; dialog = null; f ? f() : render(); },
};
function ask(title, body, label, yes) { dialog = { title, body, label, yes }; render(); }
function load(msg) {
  c.check(msg);
  const have = read(FLOOR + msg.floor), { state: s, older } = c.openOnPhone(have, msg);
  state = s; saveFloor();
  flash = older ? `Kept version ${s.version}. That file is older.` : have ? 'Updated. Everything you measured is still here.' : '';
  go('floor');
}

// ---- wiring ----
function render() {
  if (ui.screen !== 'home' && !state) ui = { screen: 'home' };
  if (ui.screen === 'shot' && !c.getShot(state, ui.shot)) ui = { screen: 'floor', uid: state.uid };
  if (ui.room && !state?.rooms[ui.room]) ui.room = null;
  $('app').innerHTML = screens[ui.screen]();
  $('over').innerHTML = dialog ? `<div class="modal"><div role="alertdialog" aria-modal="true" aria-labelledby="dt"><h2 id="dt">${esc(dialog.title)}</h2><p>${esc(dialog.body)}</p>
    <div class="two">${dialog.yes ? btn('no', 'Cancel') + btn('yes', esc(dialog.label)) : btn('no', 'OK', 'main')}</div></div></div>` : '';
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) actions[b.dataset.act](b.dataset);
});
document.addEventListener('change', async e => {
  if (e.target.id === 'file' && e.target.files[0]) {
    try {
      let msg; const text = await e.target.files[0].text();
      try { msg = JSON.parse(text); } catch (x) { throw new Error("That isn't a floor file, or it didn't finish downloading."); }
      load(msg);
    } catch (x) { ask("Couldn't load that file", x.message); }
  } else if (e.target.id.startsWith('set-')) {
    c.setSetting(state, e.target.id.slice(4), Number(e.target.value)); saveFloor(); flash = 'Saved.'; render();
  }
});
document.addEventListener('keydown', e => {  // a real keyboard works too
  if (ui.screen !== 'shot' || dialog || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[0-9.]$/.test(e.key)) actions.key({ k: e.key }); else if (e.key === 'Backspace') actions.key({ k: 'del' }); else return;
  e.preventDefault();
});

// Pick up exactly where the app was closed.
const old = read(KEY + 'ui');
if (old && old.uid) { state = read(FLOOR + old.uid); if (state) ui = old; }
render();
navigator.storage?.persist?.().catch(() => {});

async function setUpOffline() {
  const show = v => { offline = v; if (ui.screen === 'home') render(); };
  if (!navigator.serviceWorker) return show('no');
  const had = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloading) { reloading = true; location.reload(); } });
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    const watch = w => w && w.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) { update = w; if (ui.screen === 'home') render(); }
      if (w.state === 'activated') show('ready');
      if (w.state === 'redundant' && !reg.active) show('no');
    });
    if (reg.waiting) update = reg.waiting;
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    if (reg.active) show('ready');
  } catch (e) { show(navigator.serviceWorker.controller ? 'ready' : 'no'); }
}
setUpOffline();
