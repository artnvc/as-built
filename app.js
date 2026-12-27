// Screens for the on-site checklist. The rules live in core.js, the walking route in walk.js, the pictures in draw.js.
import * as c from './core.js';
import * as w from './walk.js';
import * as d from './draw.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, x => `&#${x.charCodeAt(0)};`);
const KEY = 'asbuilt.v2.', FLOOR = KEY + 'floor.', UNDO_MS = 6000;
const FRACTIONS = Array.from({ length: 16 }, (_, i) => (i ? c.fmt(i / 16).replace('"', '') : 'none'));

// ---- saving: every tap is written to the phone right away ----
let ui = { screen: 'home' }, state = null, stuck = false, offline = 'checking', update = null, dialog = null, flash = '', undo = null, clock = 0;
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
  ui = { screen, uid: state && state.uid, room: ui.room, one: ui.one, ...more };
  saveUi(); render(); window.scrollTo(0, 0);
}

// ---- sound: made on the phone, so it works offline. The colors always say the same thing. ----
let audio = null;
const soundOn = () => read(KEY + 'sound') !== false;
function wakeSound() {  // iPhones only allow sound that starts from a tap
  if (!soundOn()) return;
  try {
    if (!audio) { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; audio = new (window.AudioContext || window.webkitAudioContext)(); }
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch (e) { audio = null; }
}
function play(good) {
  if (!audio || !soundOn()) return;
  try {
    for (const [hz, from, long] of good ? [[880, 0, 0.09], [1320, 0.09, 0.14]] : [[220, 0, 0.16], [165, 0.2, 0.3]]) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + from;
      o.type = good ? 'sine' : 'square'; o.frequency.value = hz;
      g.gain.setValueAtTime(good ? 0.3 : 0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + long);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + long);
    }
  } catch (e) { /* the color still shows it */ }
}

// ---- small pieces ----
const btn = (act, text, cls = '', extra = '') => `<button type="button" class="${cls}" data-act="${act}" ${extra}>${text}</button>`;
const warnStuck = () => (stuck ? '<div class="stuck" role="alert">This phone is not saving. Send your numbers to the laptop now, before closing.</div>' : '');
const head = (title, back, right = '') => `<header>${back ? btn(back, 'Back') : ''}<h1>${esc(title)}</h1><span class="n">${right}</span></header>` + warnStuck();
const foot = html => `<div class="foot"><div>${html}</div></div>`;
const plural = (n, x) => `${n} ${x}${n === 1 ? '' : 's'}`;
const roomName = r => (r ? state.rooms[r].name : 'Outside');
const places = () => (c.liveShots(state, null).length ? [null] : []).concat(w.floorOrder(state));
const asks = (r, results) => w.inOrder(state, r, c.shotsToAsk(state, r, results));
const shown = (r, results) => w.inOrder(state, r, c.visibleShots(state, r, results));
// Screens that fill the phone exactly: a title row, progress, then whatever comes next.
const page = (title, back, right, bar, body) => `<main class="fit">${warnStuck()}<div class="top">${btn(back, '&#8249;', 'bk', 'aria-label="Back"')}<h1>${esc(title)}</h1><span class="n">${right}</span></div>${bar}${body}</main>`;
const steps = (all, results, now) => `<div class="seg ${all.length > 24 ? 'tight' : ''}" aria-hidden="true">${all.map(m => `<i class="${m === now ? 'c' : m in results ? 'd' : ''}"></i>`).join('')}</div>`;
const banner = (icon, big, small, cls = '') => `<div class="ban ${cls}">${d.icon(icon)}<div><h2 class="gl">${esc(big)}</h2><p>${esc(small)}</p></div></div>`;
const area = (kind, more = '', cls = '') => `<div class="map ${cls}" data-draw="${kind}">${more}</div>`;
const links = (...l) => `<div class="acts">${l.filter(Boolean).join('')}</div>`;
const link = (act, text, extra = '') => btn(act, text, 'plain', extra);
const undoing = () => undo && undo.uid === state?.uid && Date.now() < undo.until;
const saved = () => (undoing() ? `<div class="saved" role="status"><svg width="26" height="22" viewBox="6 8 44 30" aria-hidden="true"><path d="M12 23l11 11L45 11"/></svg><b>${undo.text}</b><span>${esc(undo.note || 'saved')}</span>${btn('undo', 'Undo')}</div>` : '');
// Numbers in a room worth a second try: rated 1 or 2, far off and never matched, or walls that don't add up.
const shaky = r => r && r.value_in != null && (r.rating <= 2 || r.status === 'kept_miss' || r.status === 'picked');
// Has this room itself been started? A door shared with the room before doesn't count.
const begun = (r, results) => shown(r, results).some(m => m in results && c.getShot(state, m).rooms.length < 2);
const recheck = (r, results) => shown(r, results).filter(m => shaky(results[m]));

const TAGS = { drawing_off: ['warn', 'Drawing looks wrong'], kept_miss: ['bad', 'Far off, not re-checked'], picked: ['warn', "Readings didn't agree"], skipped: ['small', 'Skipped'] };
function shotRow(id, results, room) {
  const s = c.getShot(state, id), r = results[id], bits = [], p = room && s.kind !== 'temp' ? w.pose(state, room, id) : {};
  const spot = p.sid ? w.whichWall(state, room, p.sid).replace(/\.$/, '') : '', name = !room || s.kind === 'temp' ? s.label : s.kind === 'wall' ? spot : w.title(state, room, id);
  const where = spot && !p.corner && !['wall', 'front'].includes(s.kind) ? ` <span class="small">${esc(spot)}</span>` : '';
  if (r) {
    if (TAGS[r.status]) bits.push(`<span class="${TAGS[r.status][0]}">${TAGS[r.status][1]}</span>`);
    if (r.rating) bits.push(`<span class="${r.rating <= 2 ? 'warn' : ''}">Sure ${r.rating} of 5</span>`);
    if (s.expected_in != null && r.value_in != null) bits.push(`<span class="nb">Drawing ${c.fmt(s.expected_in)}</span>`);
  } else if (s.when.length && s.why) bits.push(`Extra: ${esc(s.why)}`);
  return `<li><button type="button" class="${r ? '' : 'todo'}" data-act="open" data-id="${esc(id)}" data-room="${esc(room || '')}"><span>${esc(name)}${where}</span>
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

  // The whole floor: what's done, what's next, and how to get there.
  floor() {
    const results = c.currentResults(state), all = places(), left = all.reduce((n, r) => n + c.shotsToAsk(state, r, results).length, 0);
    const did = all.reduce((n, r) => n + shown(r, results).filter(m => m in results).length, 0), to = target(), unsent = c.notSentBack(state).length;
    const bar = `<div class="seg" aria-hidden="true"><i class="d" data-grow="${did}"></i><i data-grow="${left}"></i></div>`;
    const here = state.at in state.rooms ? state.at : null, started = to !== undefined && begun(to, results);
    const way = here && to && to !== here ? w.path(state, here, to) : null, mid = way ? stops(here, way).slice(0, -1) : [];
    const ban = to === undefined ? banner('ok', 'All measured', 'Send it to the laptop.', 'g')
      : banner('walk', started ? roomName(to) : `${roomName(to)} is next`, started ? `${plural(c.shotsToAsk(state, to, results).length, 'shot')} left here.` : !to ? 'Before you go in.' : mid.length ? `Through ${mid.map(roomName).join(', then ')}.` : way ? `Through the door from ${roomName(here)}.` : 'Start here.');
    const fix = all.find(r => recheck(r, results).length), n = fix !== undefined && recheck(fix, results).length;
    return page(state.name, 'home', left ? `${left} left` : 'Done', bar, note() + ban + area('floor')
      + (n ? `<div class="card row">${dot(all.indexOf(fix) + (all[0] === null ? 0 : 1) || '!', 'w')}<div><b>${esc(roomName(fix))}</b><p class="small">${plural(n, 'number')} to recheck</p></div>${btn('list', 'Go', 'plain', `data-room="${esc(fix || '')}"`)}</div>`
        : all[0] === null && to !== null && c.shotsToAsk(state, null, results).length ? `<div class="card row"><div><b>Outside</b><p class="small">${plural(c.shotsToAsk(state, null, results).length, 'shot')} left</p></div>${btn('room', 'Go', 'plain', 'data-id=""')}</div>` : '')
      + (to === undefined ? btn('send', 'Send to laptop', 'main big') : btn('room', started ? 'Keep going' : to ? `Go to ${esc(roomName(to))}` : 'Go outside', 'main big', `data-id="${esc(to || '')}"`))
      + links(link('list', 'Room list'), to === undefined ? '' : link('send', unsent ? `Send to laptop (${unsent})` : 'Send to laptop'), link('settings', 'Settings')));
  },

  // One room: where to start, how far along you are, or that it's done.
  room() {
    const r = ui.room || null, results = c.currentResults(state), all = shown(r, results), left = asks(r, results), did = all.length - left.length;
    const more = link('list', 'All shots', 'data-room=""'), name = roomName(r), bar = steps(all, results, left[0]);
    if (!left.length) {
      const bad = r ? c.troubles(state, r, results) : [], low = recheck(r, results).length, n = next(r), skips = all.filter(m => results[m].value_in == null).length;
      const add = bad.length ? (bad[0].kind === 'leaning' ? `Corners look ${c.fmt(bad[0].gap)} out of square.` : `Walls are ${c.fmt(bad[0].gap)} apart.`) : skips ? `${plural(all.length - skips, 'shot')} measured, ${skips} skipped.` : r ? `All ${all.length} measured. Walls add up.` : `${plural(all.length, 'shot')} measured.`;
      return page(name, 'floor', '', bar, note() + (bad.length ? banner('warn', 'Check the walls', add, 'y') : banner('ok', `${name} done`, add, 'g')) + area('done', saved(), 'over')
        + (bad.length || low ? `<div class="card row">${dot('!', 'w')}<div><b>${bad.length ? (bad[0].kind === 'leaning' ? 'Could be real in an old house' : "Walls don't add up") : plural(low, 'number') + ' to recheck'}</b><p class="small">${bad.length ? why(bad[0]) : 'Rated low, or far from the drawing.'}</p></div>${btn('list', 'Fix', 'plain', `data-room="${esc(r || '')}"`)}</div>` : '')
        + (n !== undefined ? `<div class="card row">${dot(n ? w.floorOrder(state).indexOf(n) + 1 : '', '')}<div><b>Next: ${esc(roomName(n))}, ${plural(c.shotsToAsk(state, n, results).length, 'shot')}</b><p class="small">${esc(wayText(r, n))}</p></div></div>${btn('nextroom', `Go to ${esc(n ? roomName(n) : 'the outside')}`, 'main big')}` : btn('floor', 'See the floor', 'main big'))
        + btn('send', 'Back up to laptop', 'wide low') + links(more));
    }
    if (begun(r, results) || (did && !r)) return page(name, 'floor', `${left.length} left`, bar, note() + banner('walk', 'Keep going', `${did} done, ${left.length} to go.`) + area('going', saved(), 'over') + btn('start', 'Next shot', 'main big') + links(more));
    if (!r) return page(name, 'floor', `${left.length} left`, bar, note() + banner('walk', 'Outside first', 'It saves shots inside.') + area('going')
      + `<div class="card row"><b class="num">${left.length}</b><div>${left.length === 1 ? 'shot' : 'shots'} along the outside.<p class="small">Can't get to it? Skip it and the app asks for other shots.</p></div></div>` + btn('start', 'Start', 'main big') + links(more));
    const e = w.entry(state, r), extra = c.shotCount(state, r, results)[1];
    return page(name, 'floor', `${left.length} left`, bar, note() + banner('walk', 'Start at A', e ? 'On your left as you walk in.' : 'The corner marked on the map.') + area('start')
      + `<div class="card row"><b class="num">${left.length}</b><div>${left.length === 1 ? 'shot' : 'shots'}${e ? ', ending back at this door' : ''}.<p class="small">Keep the wall on your left. Measure above the baseboard.${extra ? ` Up to ${extra} more if something looks off.` : ''}</p></div></div>`
      + btn('start', "I'm at A", 'main big') + links(w.doors(state, r).length > 1 ? link('door', 'I came in another way') : '', more));
  },

  // Screen 1: measure.
  shot() {
    const id = ui.shot, r = ui.room || null, s = c.getShot(state, id), results = c.currentResults(state), all = shown(r, results), left = asks(r, results), e = draft(id), was = results[id];
    const after = left.filter(m => m !== id), nxt = after.find(m => all.indexOf(m) > all.indexOf(id)) || after[0];
    const part = (k, v, unit) => btn('part', `${v == null || v === '' ? 0 : v}<small>${unit}</small>`, `q ${e.step === k ? 'on' : ''} ${v == null || v === '' ? 'e' : ''}`, `data-k="${k}" aria-label="${unit || 'fraction'} ${v || 0}"`);
    const typed = e.ft !== '' || e.inch != null || e.six != null;
    const last = e.tries.length && e.tries[e.tries.length - 1].value, side = ui.err ? `<span class="bad" id="err" role="alert">${esc(ui.err)}</span>` : e.tries.length ? `<span>You read ${c.fmt(last)}</span>` : was ? `<span>You saved ${was.value_in == null ? 'no number' : c.fmt(was.value_in)}</span>` : '';
    const askFor = (t, hint) => `<div class="ask"><b>${t}</b>${side || `<span>${hint}</span>`}</div>`;
    const pad = e.step === 'ft' ? askFor('Feet', '') + `<div class="k3">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => btn('key', n, '', `data-k="${n}"`)).join('')}${btn('short', 'under<br>1 foot', 't')}${btn('key', 0, '', 'data-k="0"')}${btn('feet', 'ft &#8250;', 'main', 'aria-label="Feet done"')}</div>`
      : e.step === 'inch' ? (!typed && undoing() ? `<div class="ask"><b>Inches</b>${btn('part', 'add feet', 'plain', 'data-k="ft"')}</div>` : askFor('Inches', 'one tap')) + `<div class="k4">${Array.from({ length: 12 }, (_, n) => btn('inch', n, e.inch === n ? 'was' : '', `data-n="${n}"`)).join('')}</div>`
        : askFor('Fraction', 'one tap, then you rate it') + `<div class="k4 fr">${FRACTIONS.map((f, n) => btn('six', f, `${n % 4 ? (n % 2 ? 'f3' : 'f2') : ''} ${e.six === n ? 'was' : ''}`, `data-n="${n}"`)).join('')}</div>`;
    return page(roomName(r), 'leave', `${left.length} left`, steps(all, results, id), `<div class="read" aria-live="polite">${!typed && saved() || part('ft', e.ft, 'ft') + part('inch', e.inch, 'in') + part('six', e.six == null ? null : e.six ? FRACTIONS[e.six] : 0, '') + btn('del', '&#9003;', 'del', 'aria-label="Delete"')}</div>`
      + banner(d.iconFor(state, r, id), w.title(state, r, id), w.tip(state, r, id)) + area('shot') + `<div class="then"><span>Then</span><b>${esc(w.thenText(state, r, id, nxt))}</b></div>` + pad
      + links(link('back', 'Last shot'), was && !e.tries.length ? link('onward', 'Keep it, go on') : '', link('skip', "Can't measure")));
  },

  // Screen 2: how sure are you? Nothing moves on until you pick one of the two buttons.
  rate() {
    const id = ui.shot, r = ui.room || null, s = c.getShot(state, id), results = c.currentResults(state), all = shown(r, results), e = draft(id), v = c.readEntry(entryOf(e)).value, exp = s.expected_in, j = judge(id, e);
    const box = (cls, t, p, more = '') => `<div class="nt ${cls}" role="status"><b>${t}</b><span>${p}</span>${more}</div>`, picks = [...e.tries, { value: v }], use = e.use ?? picks.length - 1;
    const twin = j.accept && e.tries.length && e.tries.some(t => Math.abs(t.value - v) <= c.setting(state, 'match_in') + 1e-9);
    const says = j.ask === 'again' ? box('bad', `${c.fmt(Math.abs(v - exp))} ${v > exp ? 'more' : 'less'} than the drawing`, "Measure it once more. Same number again means it's kept.")
      : j.ask === 'pick' ? box('bad', "Your readings don't agree", 'Measure again, or pick the one to keep:', `<div class="picks">${picks.map((t, i) => btn('use', c.fmt(t.value), '', `data-i="${i}" aria-pressed="${i === use}"`)).join('')}</div>`)
        : twin ? box('ok', "Same number twice, so it's kept", `${Math.abs(j.accept.value - v) > 1 / 64 ? `Saves ${c.fmt(j.accept.value)}, halfway between. ` : ''}${j.accept.status === 'drawing_off' ? 'The drawing is probably wrong here.' : ''}`)
          : exp == null ? box('', 'Nothing to compare it with', 'The drawing has no number here.') : box('ok', 'Close to the drawing', `Drawing says ${c.fmt(exp)}`);
    const nextB = btn('next', j.ask ? `Next shot, keep ${c.fmt(picks[use].value)}` : 'Next shot', `big ${j.ask ? 'wide' : 'main'} ${e.rating ? '' : 'off'}`), againB = btn('again', 'Measure again', `big ${j.ask ? 'main' : 'wide'} ${j.ask && !e.rating ? 'off' : ''}`);
    return page(roomName(r), 'fixnum', `${asks(r, results).length} left`, steps(all, results, id), `<div class="val"><p>${esc(w.title(state, r, id))}${e.tries.length ? `, ${['', '2nd', '3rd'][e.tries.length] || `${e.tries.length + 1}th`} time` : ''}</p><h2>${c.fmt(v)}</h2>${btn('fixnum', 'Fix the number', 'plain')}</div>${says}
      <div class="how2 ${ui.err ? 'bad' : ''}" id="how" role="${ui.err ? 'alert' : 'note'}">${esc(ui.err || 'How sure are you?')}</div><div class="big5" role="group" aria-labelledby="how">${[1, 2, 3, 4, 5].map(n => btn('rate', n, '', `data-n="${n}" aria-pressed="${e.rating === n}"`)).join('')}</div>
      <div class="ends"><span>a guess</span><span>nailed it</span></div>${j.ask ? againB + nextB : nextB + againB}`);
  },

  // Every shot in one room, or every room on the floor.
  list() {
    const results = c.currentResults(state), r = ui.room || null;
    if (ui.one) {
      const all = shown(r, results), bad = r ? c.troubles(state, r, results) : [];
      return head(roomName(r), 'room') + `<main>${note()}${saved()}${bad.map(b => `<div class="alert"><h3>${b.kind === 'leaning' ? 'The corners are not square' : "Walls don't add up"}</h3><p>${why(b)}</p></div>`).join('')}
        <p class="small">Tap one to measure or fix it.</p><ul class="list">${all.map(m => shotRow(m, results, r)).join('')}</ul>${btn('add', 'Add a shot', 'wide')}</main>`;
    }
    return head('Room list', 'floor') + `<main>${note()}${saved()}${places().map(p => {
      const n = c.shotCount(state, p, results), did = shown(p, results).filter(m => m in results);
      return `<ul class="list"><li><button type="button" class="room" data-act="room" data-id="${esc(p || '')}"><span>${esc(roomName(p))}</span><b class="${n[0] ? '' : 'good'}">${n[0] ? (did.length ? `${n[0]} left` : plural(n[0], 'shot')) : 'Done'}</b>${n[0] && n[1] ? `<span class="sub">up to ${n[1]} more if something looks off</span>` : ''}</button></li>${did.map(m => shotRow(m, results, p)).join('')}</ul>`;
    }).join('')}</main>`;
  },

  settings() {
    const opt = (key, list) => list.map(v => `<option value="${v}" ${c.setting(state, key) === v ? 'selected' : ''}>${c.fmt(v)}</option>`).join('');
    const with_ = (key, list) => [...new Set([...list, c.setting(state, key)])].sort((a, b) => a - b);
    const gaps = Object.values(state.results).map(r => r.gap_in).filter(g => g != null && g <= 2).sort((a, b) => a - b);
    return head('Settings', 'floor') + `<main>${note()}
      <div class="card row"><div><b>Sound</b><p class="small">One sound for saved, another for a number that looks off. Your phone's silent switch can mute it.</p></div>${btn('sound', soundOn() ? 'On' : 'Off', soundOn() ? 'main' : '')}</div>
      <div class="card"><label for="set-match_in">Two readings match if they're within</label><select id="set-match_in">${opt('match_in', with_('match_in', [0.125, 0.25, 0.375, 0.5, 0.75, 1]))}</select>
      <p class="small">${gaps.length ? `So far you've measured ${plural(gaps.length, 'thing')} more than once. The repeats were typically ${c.fmt(gaps[Math.floor(gaps.length / 2)])} apart.` : 'Loosen this if old plaster keeps giving slightly different numbers.'}</p></div>
      <div class="card"><label for="set-miss_in">Ask me to measure again when I'm off by more than</label><select id="set-miss_in">${opt('miss_in', with_('miss_in', [0.5, 1, 2, 3, 6]))}</select></div>
      <p class="small">Changes apply from now on. Numbers you already saved don't change.</p>
      <p class="small">${c.notSentBack(state).length ? `${plural(c.notSentBack(state).length, 'reading')} not confirmed by the laptop yet. They stay on this phone either way.` : 'The laptop has everything.'}${state.shared ? ` Last sent ${esc(new Date(state.shared).toLocaleString())}.` : ''} Floor file version ${esc(state.version)}.</p>${btn('remove', 'Remove floor', 'wide')}</main>`;
  },

  add() {
    return head('Add a shot', 'list') + `<main><h2>${esc(roomName(ui.room))}</h2><p>For something the list missed. You'll place it in the model later.</p>
      <label for="newname">What are you measuring?</label><input type="text" id="newname" maxlength="80" autocomplete="off" placeholder="Like: closet depth"><p id="err" role="alert">${esc(ui.err || '')}</p></main>`
      + foot(btn('list', 'Cancel', '', `data-room="${esc(ui.room || '')}"`) + btn('addgo', 'Add and measure', 'main'));
  },
};
const dot = (t, cls) => `<span class="dot ${cls}">${t}</span>`;
function why(b) {
  const names = ids => ids.map(i => c.fmt(c.currentResults(state)[i].value_in)).join(' + ');
  return b.kind === 'leaning' ? `The diagonal is ${c.fmt(b.gap)} away from a square room.` : `${names(b.a)} on one side, ${names(b.b)} on the other.`;
}
function note() {
  const t = flash; flash = '';
  return t ? `<div class="alert ok told" role="status"><p>${esc(t)}</p></div>` : '';
}

// ---- pictures: drawn once the screen is laid out, to fill the space that's left ----
const pictures = {
  floor(W, H) {
    const results = c.currentResults(state), to = target(), rooms = {};
    w.floorOrder(state).forEach((r, i) => {
      const left = c.shotsToAsk(state, r, results).length, did = begun(r, results), fix = recheck(r, results).length;
      rooms[r] = { n: i + 1, state: r === to ? 'next' : fix ? 'fix' : left ? 'todo' : 'done', note: fix && r !== to ? `${fix} to recheck` : left ? (did ? `${left} left` : plural(left, 'shot')) : 'done' };
    });
    const here = state.at in state.rooms ? state.at : null;
    return d.floorMap(state, rooms, W, H, here, here && to && to !== here ? w.path(state, here, to) : null);
  },
  start(W, H) {
    const e = w.entry(state, ui.room), up = e ? w.outward(state, e.seg).map(x => -x) : [0, 1];
    return d.roomMap(state, { W, H, rooms: [ui.room], up, results: {}, walk: true, enter: e?.id, names: true, margins: [44, 30, 44, 58], doorText: e ? { [e.id]: 'you come in here' } : {} });
  },
  going(W, H) {
    const r = ui.room || null, results = c.currentResults(state), id = asks(r, results)[0], p = w.pose(state, r, id);
    return d.roomMap(state, { W, H, rooms: r ? roomsFor(r, id) : w.roomIds(state), up: p.up, results, now: p.a && p, names: !r });
  },
  done(W, H) {
    const r = ui.room || null, results = c.currentResults(state), n = next(r), door = r && n && w.path(state, r, n)?.[0], side = door && state.openings[door].sides.find(x => x.room === r);
    return d.roomMap(state, { W, H, rooms: r ? [r] : w.roomIds(state), up: side ? w.outward(state, side.seg) : [0, 1], results, names: !r, exit: door || null, margins: [40, undoing() ? 88 : 34, 40, 16], doorText: side ? { [door]: `to ${roomName(w.doors(state, r).find(x => x.id === door).to)}` } : {} });
  },
  shot(W, H, box) {
    const id = ui.shot, r = ui.room || null, s = c.getShot(state, id), results = c.currentResults(state), p = w.pose(state, r, id);
    if (r && ['opening', 'offset', 'thickness', 'ext_thickness'].includes(s.kind) && p.sid) {
      const mini = d.roomMap(state, { W: 92, H: 76, rooms: [r], up: p.up, results, now: p, small: true });
      return (H < 170 ? `<div class="beside">${d.closeUp(state, r, id, W - 100, H)}</div>` : d.closeUp(state, r, id, W, H, 96)) + `<div class="mini">${mini}</div>`;
    }
    const a = ((ui.turn || 0) % 4) * Math.PI / 2, up = [p.up[0] * Math.cos(a) - p.up[1] * Math.sin(a), p.up[0] * Math.sin(a) + p.up[1] * Math.cos(a)];
    const e = r && w.entry(state, r), nxt = r && asks(r, results).filter(m => m !== id).find(m => shown(r, results).indexOf(m) > shown(r, results).indexOf(id)), g = nxt && c.getShot(state, nxt);
    return d.roomMap(state, { W, H, rooms: r ? roomsFor(r, id) : w.roomIds(state), up, results, now: p.a && p, ghost: g?.kind === 'wall' ? g.seg : null, names: !r || s.kind === 'through', doorText: e && s.kind !== 'through' ? { [e.id]: 'door' } : {} })
      + btn('turn', '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M16.5 7A7.5 7.5 0 1 0 17.5 11M17 2.5V7h-4.5"/></svg>', 'turn', 'aria-label="Turn the map"');
  },
};
const roomsFor = (r, id) => { const s = c.getShot(state, id); return s.kind === 'through' ? s.rooms : [r]; };
function paint() {
  for (const e of document.querySelectorAll('[data-grow]')) e.style.flexGrow = e.dataset.grow;
  for (const e of document.querySelectorAll('.gl')) for (const z of [32, 28, 24]) { e.style.fontSize = z + 'px'; if (e.scrollWidth <= e.clientWidth) break; }
  for (const e of document.querySelectorAll('.val h2')) for (const z of [66, 56, 48]) { e.style.fontSize = z + 'px'; if (e.scrollWidth <= e.clientWidth) break; }
  for (const e of document.querySelectorAll('[data-draw]')) {
    const t = document.createElement('div');
    t.className = 'pic'; t.innerHTML = pictures[e.dataset.draw](e.clientWidth, e.clientHeight);
    e.querySelector('.pic')?.remove(); e.prepend(t);
  }
}

// ---- getting around ----
// Where to go next: finish the room you're in, then the closest one left. undefined when the floor is done.
function target() {
  const has = r => c.shotsToAsk(state, r).length, all = places();
  if (all.includes(state.at) && has(state.at)) return state.at;
  return all.includes(state.at) ? next(state.at) : all.find(has);
}
function next(r) {
  const p = places(), i = p.indexOf(r);
  return [...p.slice(i + 1), ...p.slice(0, i)].find(x => c.shotsToAsk(state, x).length);
}
// The rooms you pass through, in order, ending with the one you're going to.
function stops(from, way) {
  let r = from;
  return way.map(id => (r = w.doors(state, r).find(x => x.id === id).to));
}
function wayText(from, to) {
  if (!to) return 'Back out the front door.';
  if (!from) return 'Go in and start on your left.';
  const way = w.path(state, from, to);
  if (!way) return 'Not joined by a door on the drawing.';
  const mid = stops(from, way).slice(0, -1);
  return mid.length ? `Through ${mid.map(roomName).join(', then ')}. Start on your left.` : 'Through this door. Start on your left.';
}
// Walking into a room nobody has measured yet: remember which door you came through.
function arrive(room) {
  if (!room || !state.rooms[room]) return;
  const results = c.currentResults(state), here = state.at in state.rooms ? state.at : null;
  if (begun(room, results) || !here || here === room) return;
  const way = w.path(state, here, room);
  if (way?.length) { state.entry = { ...state.entry, [room]: way[way.length - 1] }; saveFloor(); }
}

// ---- entry ----
function firstStep(id) {
  const s = c.getShot(state, id);
  return ['thickness', 'ext_thickness', 'depth'].includes(s.kind) || (s.expected_in != null && s.expected_in < 10) ? 'inch' : 'ft';
}
const emptyEntry = (id, tries = []) => ({ v: 2, ft: '', inch: null, six: null, step: firstStep(id), rating: null, use: null, tries });
function draft(id) {
  const e = state.drafts[id];
  return e && e.v === 2 ? e : (state.drafts[id] = emptyEntry(id, e?.tries));  // a half-typed number from the older keypad starts over
}
const entryOf = e => ({ ft: e.ft, inch: e.inch == null ? '' : String(e.inch), six: e.six || 0 });
const judge = (id, e) => c.decide([...e.tries, { value: c.readEntry(entryOf(e)).value, rating: e.rating }], c.getShot(state, id).expected_in, c.setting(state, 'match_in'), c.setting(state, 'miss_in'));
function openShot(id, room, from) { go('shot', { shot: id, room, from }); }
// After typing one part, go to the next empty one. When all three are in, rate it.
function onward(id, e) {
  ui.err = '';
  if (e.inch == null) e.step = 'inch'; else if (e.six == null) e.step = 'six'; else {
    if (c.readEntry(entryOf(e)).value === 0 && c.getShot(state, id).kind !== 'depth') {
      state.drafts[id] = emptyEntry(id, e.tries); saveFloor(); return fail("That's zero. Type it again.");
    }
    e.use = null; saveFloor(); go('rate', { shot: id, from: ui.from });
    if (judge(id, e).ask) play(false);
    return;
  }
  saveFloor(); saveUi(); render();
}
function advance(id) {
  const room = ui.room || null, ask = asks(room);
  if (ui.from === 'list') return go('list');
  if (!ask.length) return go('room', { room });
  const all = shown(room), i = all.indexOf(id);
  openShot(ask.find(m => all.indexOf(m) > i) || ask[0], room, 'room');
}
function accept(id, result, tries, was, added) {
  const room = ui.room || null, before = c.shotsToAsk(state, room);
  const res = c.addResult(state, id, result, tries);
  delete state.drafts[id];
  state.at = room;
  if (room && !state.entry?.[room] && w.entry(state, room)) state.entry = { ...state.entry, [room]: w.entry(state, room).id };
  saveFloor();
  const extra = c.shotsToAsk(state, room).filter(m => !before.includes(m)).length;
  undo = { uid: state.uid, shot: id, room, from: ui.from, one: ui.one, res, added, draft: was, screen: result.value == null ? 'shot' : 'rate', until: Date.now() + UNDO_MS,
    text: result.value == null ? 'Skipped' : c.fmt(result.value), note: extra ? `${result.value == null ? '' : 'saved, '}${plural(extra, 'extra shot')} added` : result.value == null ? ' ' : 'saved' };
  clearTimeout(clock);
  clock = setTimeout(() => { if (undo && !undoing()) { undo = null; if (['shot', 'room', 'list'].includes(ui.screen) && !dialog) render(); } }, UNDO_MS + 30);
  play(true);
  advance(id);
}
function fail(text) { ui.err = text; render(); }

const actions = {
  home() { state = null; go('home'); },
  floor(x) { if (x.id) state = read(FLOOR + x.id); if (!state) return go('home'); go('floor'); },
  room(x) { const room = 'id' in x ? x.id || null : ui.room; arrive(room); go('room', { room }); },
  nextroom() { const room = next(ui.room || null); arrive(room); go('room', { room }); },
  door() {
    const r = ui.room, all = w.doors(state, r), i = all.findIndex(x => x.id === w.entry(state, r).id);
    state.entry = { ...state.entry, [r]: all[(i + 1) % all.length].id }; saveFloor(); render();
  },
  list(x) { go('list', ui.screen === 'room' ? { one: true } : 'room' in x ? { room: x.room || null, one: true } : ui.screen === 'add' ? { one: true } : { one: false }); },
  settings() { go('settings'); },
  add() { go('add'); },
  addgo() {
    const label = $('newname').value.trim();
    if (!label) return fail('Give it a name first.');
    const id = 'T-' + c.uid();
    state.temp_shots[id] = { id, label, room: ui.room || null };
    saveFloor(); openShot(id, ui.room, 'room');
  },
  start() { openShot(asks(ui.room || null)[0], ui.room, 'room'); },
  open(x) { openShot(x.id, x.room || null, 'list'); },
  leave() { if (ui.from === 'list') go('list'); else go('room'); },
  back() {
    const room = ui.room || null, all = shown(room), i = all.indexOf(ui.shot);
    if (i > 0) openShot(all[i - 1], room, ui.from); else actions.leave();
  },
  onward() { advance(ui.shot); },
  turn() { ui.turn = ((ui.turn || 0) + 1) % 4; saveUi(); render(); },
  key(x) {
    const e = draft(ui.shot);
    undo = null; ui.err = '';
    if (e.ft.length < 3) e.ft = (e.ft === '0' ? '' : e.ft) + x.k;
    saveFloor(); render();
  },
  feet() { const e = draft(ui.shot); if (e.ft === '') return fail('Type the feet first.'); onward(ui.shot, e); },
  short() { const e = draft(ui.shot); undo = null; e.ft = ''; onward(ui.shot, e); },
  inch(x) { const e = draft(ui.shot); undo = null; e.inch = +x.n; onward(ui.shot, e); },
  six(x) { const e = draft(ui.shot); undo = null; e.six = +x.n; onward(ui.shot, e); },
  part(x) { const e = draft(ui.shot); e.step = x.k; undo = null; if (x.k === 'ft') e.ft = ''; ui.err = ''; saveFloor(); render(); },
  del() {
    const e = draft(ui.shot);
    ui.err = '';
    if (e.step === 'six') { e.step = 'inch'; e.six = null; e.inch = null; } else if (e.step === 'inch') { e.step = 'ft'; e.inch = null; } else if (e.ft) e.ft = e.ft.slice(0, -1);
    saveFloor(); render();
  },
  fixnum() { const e = draft(ui.shot); Object.assign(e, { step: 'six', rating: null, use: null }); saveFloor(); go('shot', { shot: ui.shot, from: ui.from }); },
  rate(x) { draft(ui.shot).rating = +x.n; ui.err = ''; saveFloor(); render(); },
  use(x) { draft(ui.shot).use = +x.i; saveFloor(); render(); },
  next() {
    const id = ui.shot, e = draft(id), j = judge(id, e), was = JSON.parse(JSON.stringify(e));
    if (!e.rating) return fail('Tap 1 to 5 first.');
    const r = c.addReading(state, id, c.readEntry(entryOf(e)).value, e.rating), tries = [...e.tries, r];
    accept(id, j.accept || { ...tries[e.use ?? tries.length - 1], status: j.ask === 'again' ? 'kept_miss' : 'picked' }, tries, was, r.id);
  },
  again() {
    const id = ui.shot, e = draft(id);
    if (!e.rating && judge(id, e).ask) return fail('Tap 1 to 5 first.');  // it still counts toward "same number twice"
    const tries = e.rating ? [...e.tries, c.addReading(state, id, c.readEntry(entryOf(e)).value, e.rating)] : e.tries;
    state.drafts[id] = emptyEntry(id, tries);
    saveFloor(); go('shot', { shot: id, from: ui.from });
  },
  skip() { const id = ui.shot, e = draft(id); accept(id, { value: null, rating: null, status: 'skipped' }, e.tries, JSON.parse(JSON.stringify(e)), null); },
  undo() {
    if (!undoing()) return render();
    const u = undo; undo = null;
    delete state.results[u.res];
    if (u.added) delete state.readings[u.added];
    state.drafts[u.shot] = u.draft;
    saveFloor(); go(u.screen, { shot: u.shot, room: u.room, from: u.from, one: u.one });
  },
  sound() { put(KEY + 'sound', !soundOn()); wakeSound(); play(true); render(); },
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
  if (state) state.drafts ||= {};
  if (ui.room && !state?.rooms[ui.room]) ui.room = null;
  if (['shot', 'rate'].includes(ui.screen) && !shown(ui.room || null).includes(ui.shot)) ui = { screen: 'floor', uid: state.uid };
  if (ui.screen === 'rate' && c.readEntry(entryOf(draft(ui.shot))).error) ui.screen = 'shot';
  $('app').innerHTML = screens[ui.screen]();
  paint();
  $('over').innerHTML = dialog ? `<div class="modal"><div role="alertdialog" aria-modal="true" aria-labelledby="dt"><h2 id="dt">${esc(dialog.title)}</h2><p>${esc(dialog.body)}</p>
    <div class="two">${dialog.yes ? btn('no', 'Cancel') + btn('yes', esc(dialog.label)) : btn('no', 'OK', 'main')}</div></div></div>` : '';
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) { wakeSound(); actions[b.dataset.act](b.dataset); }
});
let size = '';
window.addEventListener('resize', () => { const now = innerWidth + 'x' + innerHeight; if (now !== size) { size = now; paint(); } });
document.fonts?.ready.then(() => paint());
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
  const feet = draft(ui.shot).step === 'ft';
  if (feet && /^[0-9]$/.test(e.key)) actions.key({ k: e.key }); else if (feet && e.key === 'Enter' && document.activeElement === document.body) actions.feet(); else if (e.key === 'Backspace') actions.del(); else return;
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
