// Screens for the on-site checklist. The rules live in core.js, the walking route in walk.js, the pictures in draw.js,
// sharing with other phones in team.js, and the line to the laptop in desk.js.
import * as c from './core.js';
import * as w from './walk.js';
import * as d from './draw.js';
import * as t from './team.js';
import { Desk, AWAKE } from './desk.js';
import { HOST, connect } from './online.js';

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
const saveFloor = () => { put(FLOOR + state.uid, state); if (team?.state === state) team.kick(); };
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

// ---- people: names kept on this phone. An owner with a password comes later; see desk/online/SETUP.md. ----
const NAME_MAX = 20;
const people = () => read(KEY + 'people') || { list: [], now: null };
const user = () => { const p = people(); return p.list.find(x => x.id === p.now); };
const phoneId = () => { let id = read(KEY + 'phone'); if (!id) put(KEY + 'phone', id = c.uid()); return id; };
const initial = n => `<span class="face">${esc([...n][0].toUpperCase())}</span>`;

// ---- sharing: only runs when online.js has an address and this floor has a code ----
let team = null;
const TEAM = KEY + 'team.';
function startTeam(floor, saved) {
  const mine = new t.Team({
    connect, state: floor, saved, me: { id: phoneId(), name: user()?.name || 'Someone' },
    hold: () => (undo && undo.uid === mine.state?.uid && Date.now() < undo.until ? [undo.res, undo.added] : []),
    on: {
      change() { if (team !== mine) return; if (state && mine.state?.uid === state.uid) state = mine.state; if (saved.solo) company(mine); refresh(); },
      save: () => { if (team === mine && mine.state && !mine.closed) { put(FLOOR + mine.state.uid, mine.state); put(TEAM + mine.state.uid, saved); desk?.kick(); } },
      floor(msg) {
        const have = read(FLOOR + msg.floor), s = c.openOnPhone(have, msg).state;
        put(FLOOR + s.uid, s); put(TEAM + s.uid, saved);
        if (team === mine && ui.screen === 'join') setTimeout(() => { state = mine.state; flash = have ? 'Joined. Everything you measured is still here.' : 'Joined.'; go('floor'); });
        return s;
      },
      lost(list) {
        const n = mine.unsent(), who = and([...new Set(list.map(x => x.name))]), rooms = and(list.map(x => roomName(x.room, mine.state)));
        play(false);
        if (state === mine.state) ask(`${who} ${list.length > 1 && who.includes(' and ') ? 'have' : 'has'} ${rooms} now`, `This phone was out of touch for over an hour, so ${who} took over. Everything you measured is kept${n ? ' and is being shared now' : ' and shared'}. You can look, but not measure there.`);
      },
      free(x) { if (state === mine.state) { opened = x; if (!measuring() && !dialog) tellFree(); else refresh(); } },
    },
  });
  return mine;
}
function openTeam() {
  if (team && team.state === state) return;
  const saved = state && HOST && read(TEAM + state.uid);
  if (team) {
    const had = team.rooms().map(r => roomName(r, team.state));
    if (had.length) flash = `Let go of ${and(had)} in ${team.state.name}.`;
    team.leave(); team = null; opened = null;
  }
  if (saved) team = startTeam(state, saved);
}
// A floor can be on the server just for the laptop, with nobody else on it (solo). Then there are no rooms to claim. The moment someone else
// turns up, it's an ordinary shared floor, and the room being measured right now is claimed so nobody has to stop.
const crew = () => (team && !team.saved.solo ? team : null);
function company(mine) {
  if (mine.joining || !Object.keys(mine.saved.people).some(k => k !== mine.me.id)) return;
  mine.joining = true;
  const end = () => { mine.saved.solo = false; mine.on.save(); if (team === mine) { flash = 'Someone else is on this floor now, so claim a room before you measure in it.'; refresh(); } };
  if (state === mine.state && ['shot', 'rate', 'add'].includes(ui.screen)) mine.claim(ui.room || null).then(end); else end();
}

// ---- the laptop: one link for the whole phone. Tapping "Done, send to laptop" leaves word there, and the helper does the rest ----
let desk = null;
const DESK = KEY + 'desk';
function startDesk(saved) {
  const mine = new Desk({
    connect, saved, me: { id: phoneId(), name: user()?.name || 'Someone' },
    on: {
      change() { if (desk === mine && ['home', 'link', 'laptop'].includes(ui.screen)) refresh(); },
      save() { if (desk === mine && saved.ok) put(DESK, saved); },
      linked() { if (desk !== mine) return; flash = 'Linked to your laptop.'; if (ui.screen === 'link') { ui.typed = ''; if (ui.back === 'laptop' && state) go('laptop'); else render(); } },
      wrong() { if (desk !== mine) return; desk = null; if (ui.screen === 'link') fail("That code is for a floor, not your laptop. Use Join with a code for it."); },
      has: id => !!read(FLOOR + id),
      floor(v, plan) {
        const at = team?.state?.uid === v.floor;
        if (plan && !read(FLOOR + v.floor)) {
          const s = c.openOnPhone(null, plan).state;
          s.received = plan.received || [];
          put(FLOOR + v.floor, s);
          if (!read(FLOOR + v.floor)) return false;  // the phone is full: don't pretend it's here
          if (ui.screen === 'home') flash = `${s.name} is here from your laptop.`;
        }
        if (!at && !read(TEAM + v.floor)) { put(TEAM + v.floor, { code: v.code, solo: true }); if (state?.uid === v.floor) openTeam(); }
        return true;
      },
      got(v) {
        const open = state?.uid === v.floor, s = open ? state : read(FLOOR + v.floor);
        if (!s) return;
        const ids = new Set(v.ids || []), more = ['readings', 'results', 'temp_shots', 'flags'].flatMap(k => Object.keys(s[k])).filter(i => ids.has(i.slice(0, 10)) && !s.received.includes(i));
        if (more.length) { s.received = [...s.received, ...more].sort(); put(FLOOR + s.uid, s); }
      },
      ready(id) {
        const live = team?.state?.uid === id, s = live ? team.state : read(FLOOR + id), v = live ? team.saved : read(TEAM + id);
        if (!s || v?.plan == null) return null;
        const all = ['readings', 'results', 'temp_shots'].flatMap(k => Object.keys(s[k])), sent = new Set(live ? team.sent : v.sent || []);
        return all.every(i => sent.has(i)) && !(live && team.waiting().length) ? all.length : null;
      },
    },
  });
  return mine;
}
const linked = () => !!desk?.saved.ok;
function sendDone() {
  undo = null;
  if (!team) { const saved = { code: t.newCode(), solo: true }; put(TEAM + state.uid, saved); team = startTeam(state, saved); }
  desk.ask(state.uid, state.name, team.saved.code, user()?.name || 'Someone'); team.kick(0); go('laptop');
}
const awake = () => { const a = desk.ago(); return a == null ? 'Not heard from yet' : a < AWAKE ? 'On now' : `Last on ${ago(a)}`; };

// Who else has this room, or null.
const blocked = room => { const l = team?.lockOf(room); return l && !team.has_room(room) ? l : null; };
// Not shared, or claimed by this phone. Anyone can look at a room, but only its owner measures in it.
const mine = room => !crew() || team.has_room(room);
let claiming;  // the room being claimed right now
async function claim(room, then) {
  if (mine(room)) { team?.stay(room); return then(); }
  if (claiming !== undefined) return;
  const at = team, from = ui.screen; claiming = room; render();
  const got = await at.claim(room);
  claiming = undefined;
  if (team !== at || ui.screen !== from || (from === 'room' && (ui.room || null) !== room)) return render();  // walked off meanwhile: the room is still theirs
  if (got === 'yes') return then();
  play(false);
  flash = got === 'no' ? `${blocked(room)?.name || 'Someone else'} got here first.` : got === 'full' ? FULL : "Couldn't reach the server. Try again when you have a signal.";
  render();
}
// The button that starts work in a room. With no signal it says why it can't.
const claimBtn = (room, text) => (mine(room) ? btn('start', text, 'main big') : claiming !== undefined ? btn('no', 'Claiming...', 'main big off', 'disabled')
  : full() ? (doneRooms().length ? btn('sync', 'Sync to free up a claim', 'main big') : btn('claims', `You have ${t.MOST} rooms. Let go of one.`, 'wide big')) : team.up || team.kept(room) ? btn('start', `Claim and ${text === 'Next shot' ? 'keep going' : 'start'}`, 'main big') : btn('no', 'Needs a signal to claim', 'big off', 'disabled'));
const FULL = `You have ${t.MOST} rooms, which is the most. Sync, or let go of one first.`;
const full = () => team.rooms().length >= t.MOST;
const doneRooms = () => (crew() ? team.rooms().filter(r => team.done(r)) : []);
const and = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const clockTime = at => { const x = new Date(at - (team?.saved.skew || 0)), day = x.toDateString() === new Date().toDateString() ? '' : x.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', '; return day + x.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
// News that can't wait for the map: someone asks for a room, or a room you asked for opened up. While measuring it's only a button in the corner.
let opened = null;
const measuring = () => ['shot', 'rate', 'add'].includes(ui.screen);
function chip() {
  const q = team?.state === state && team?.asked()[0];
  return q ? btn('asked', `${esc(q.name)} asks`, 'plain chip', `aria-label="${esc(q.name)} asks for ${esc(roomName(q.room))}"`) : opened && measuring() ? btn('freed', `${esc(roomName(opened.room))} is free`, 'plain chip') : '';
}
function tellFree() {
  const x = opened; opened = null;
  if (!x || blocked(x.room)) return render();
  ask(`${roomName(x.room)} is free`, `${x.name} let go of it. It isn't saved for you, so claim it before someone else does.`, 'Go there', () => { arrive(x.room); go('room', { room: x.room }); }, 'Not now');
}
const ago = ms => (ms < 90000 ? 'just now' : ms < 90 * 60000 ? `${Math.round(ms / 60000)} min ago` : ms < 36 * 3600000 ? `${Math.round(ms / 3600000)} hours ago` : 'days ago');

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
const head = (title, back, right = '') => `<header>${back ? btn(back, 'Back') : ''}<h1>${esc(title)}</h1><span class="n">${ui.screen === 'list' && chip() || right}</span></header>` + warnStuck();
const foot = html => `<div class="foot"><div>${html}</div></div>`;
const plural = (n, x) => `${n} ${x}${n === 1 ? '' : 's'}`;
const roomName = (r, s = state) => (r ? s.rooms[r]?.name || 'A room' : 'Outside');
const places = () => (c.liveShots(state, null).length ? [null] : []).concat(w.floorOrder(state));
const asks = (r, results) => w.inOrder(state, r, c.shotsToAsk(state, r, results));
const shown = (r, results) => w.inOrder(state, r, c.visibleShots(state, r, results));
// Screens that fill the phone exactly: a title row, progress, then whatever comes next.
const page = (title, back, right, bar, body) => `<main class="fit">${warnStuck()}<div class="top">${back ? btn(back, '&#8249;', 'bk', 'aria-label="Back"') : ''}<h1>${esc(title)}</h1><span class="n">${ui.screen !== 'floor' && state && chip() || right}</span></div>${bar}${body}</main>`;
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
const recheck = (r, results, two = c.clashes(state)) => shown(r, results).filter(m => shaky(results[m]) || two[m]);

const TAGS = { drawing_off: ['warn', 'Drawing looks wrong'], kept_miss: ['bad', 'Far off, not re-checked'], picked: ['warn', "Readings didn't agree"], skipped: ['small', 'Skipped'] };
function shotRow(id, results, room, look = false, two = c.clashes(state)) {
  const s = c.getShot(state, id), r = results[id], bits = [], p = room && s.kind !== 'temp' ? w.pose(state, room, id) : {};
  const spot = p.sid ? w.whichWall(state, room, p.sid).replace(/\.$/, '') : '', name = !room || s.kind === 'temp' ? s.label : s.kind === 'wall' ? spot : w.title(state, room, id);
  const where = spot && !p.corner && !['wall', 'front'].includes(s.kind) ? ` <span class="small">${esc(spot)}</span>` : '';
  if (r) {
    if (TAGS[r.status]) bits.push(`<span class="${TAGS[r.status][0]}">${TAGS[r.status][1]}</span>`);
    if (two[id]) bits.push(`<span class="bad">Two people got different numbers: ${two[id].map(x => `${c.fmt(x.value_in)} ${esc(x.by_name)}`).join(', ')}</span>`);
    if (r.rating) bits.push(`<span class="${r.rating <= 2 ? 'warn' : ''}">Sure ${r.rating} of 5</span>`);
    if (r.by && r.by !== user()?.id && !two[id]) bits.push(`<span class="nb">By ${esc(r.by_name)}</span>`);
    if (s.expected_in != null && r.value_in != null) bits.push(`<span class="nb">Drawing ${c.fmt(s.expected_in)}</span>`);
  } else if (s.when.length && s.why) bits.push(`Extra: ${esc(s.why)}`);
  return `<li><button type="button" class="${r ? '' : 'todo'}" ${look ? 'disabled' : ''} data-act="open" data-id="${esc(id)}" data-room="${esc(room || '')}"><span>${esc(name)}${where}</span>
    <b>${r ? (r.value_in == null ? '-' : c.fmt(r.value_in)) : ''}</b>${bits.length ? `<span class="sub">${bits.join(' &nbsp; ')}</span>` : ''}</button></li>`;
}

// ---- screens ----
const screens = {
  home() {
    const fs = floors();
    const off = { ready: '<p class="good"><b>Ready to use with no signal.</b></p>', checking: '<p class="small">Saving the app for offline use...</p>', no: '<p class="bad">Offline use is not set up yet. Open this once with a signal.</p>' }[offline];
    return head('As-Built') + `<main>${off}${note()}
      <div class="card row">${initial(user().name)}<div><b>${esc(user().name)}</b><p class="small">Measuring on this phone</p></div>${btn('people', 'Change', 'plain')}</div>
      ${update ? `<div class="alert ok"><h3>A new version is ready</h3>${btn('update', 'Update now', 'main wide')}</div>` : ''}
      ${fs.length ? `<h2>Your floors</h2><ul class="list">${fs.map(f => `<li><button type="button" data-act="floor" data-id="${esc(f.uid)}"><span>${esc(f.name)}</span><b>${Object.keys(f.results).length ? plural(Object.keys(f.results).length, 'reading') : ''}</b>
        ${c.notSentBack(f).length ? `<span class="sub warn">${plural(c.notSentBack(f).length, 'reading')} not confirmed by the laptop</span>` : ''}</button></li>`).join('')}</ul>` : '<h2>No floors yet</h2><p>Load the file your laptop made, or try the sample.</p>'}
      <label class="btn main wide">Load a floor file<input type="file" id="file" accept=".json,application/json"></label>
      ${HOST ? btn('join', 'Join with a code', 'wide') + (linked() ? Object.entries(desk.saved.offer).filter(([id]) => !read(FLOOR + id)).map(([id, x]) => btn('fetch', x.want ? `Getting ${esc(x.name)}...` : `Get ${esc(x.name)} from the server`, 'wide', `data-id="${esc(id)}"`)).join('') : '') + btn('link', linked() ? `Laptop: ${awake().toLowerCase()}` : 'Link to your laptop', 'wide') : ''}
      ${btn('sample', 'Try the sample floor', 'wide')}</main>`;
  },

  // Who's holding this phone. Typing a name is all it takes.
  user() {
    const p = people(), edit = p.list.find(x => x.id === ui.edit);
    if (ui.edit || !p.list.length) return page('As-Built', p.list.length ? 'people' : '', '', '', banner('people', edit ? 'Change name' : p.list.length ? 'Add a person' : "Who's measuring?", 'It shows on the room you are in.')
      + `<div class="field"><label for="who">${edit ? 'Name' : 'Your name'}</label><input type="text" id="who" maxlength="${NAME_MAX}" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" value="${esc(ui.typed ?? edit?.name ?? '')}"><p id="err" role="alert">${esc(ui.err || '')}</p></div>
        <p class="small gap">Saved on this phone. No password. People you share a floor with can see it.</p><div class="grow"></div>${btn('saveuser', 'Save', 'main big')}`);
    return page('As-Built', 'home', '', '', banner('people', "Who's measuring?", 'Tap a name to switch.')
      + `<ul class="who grow">${p.list.map(x => `<li><button type="button" data-act="pick" data-id="${esc(x.id)}" aria-pressed="${x.id === p.now}">${initial(x.name)}<span>${esc(x.name)}<small>${x.id === p.now ? 'Measuring now' : 'Also on this phone'}</small></span></button>${btn('rename', 'Rename', 'plain', `data-id="${esc(x.id)}" aria-label="Rename ${esc(x.name)}"`)}</li>`).join('')}</ul>`
      + btn('adduser', 'Add a person', 'wide low') + btn('home', 'Done', 'main big'));
  },

  // Type or paste the code someone sent.
  join() {
    const looking = team && !team.state, none = looking && team.up && ui.asked && Date.now() - ui.asked > 6000;
    return page('Join a floor', 'home', '', '', banner('people', 'Measure together', 'You get the same floor they have.')
      + `<div class="field"><label for="code">Code</label><input type="text" id="code" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" value="${esc(ui.typed || '')}"><p id="err" role="alert">${esc(ui.err || (none ? 'No floor for that code yet. Check it, and that the other phone has a signal.' : ''))}</p></div>
        <p class="small gap">${looking && !none ? (team.up ? 'Getting the floor...' : 'Waiting for a signal...') : 'Ask the person who shared the floor to send it. Then paste it here.'}</p><div class="grow"></div>${btn('joingo', 'Join', 'main big')}`);
  },

  // Link this phone to the laptop, once. Works with no floor open, since new floors come from there.
  link() {
    const back = ui.back === 'laptop' && state ? 'laptop' : ui.back === 'settings' && state ? 'settings' : 'home';
    if (linked()) return page('Your laptop', back, '', '', note() + banner(desk.up ? 'ok' : 'warn', desk.up ? 'Linked' : 'No signal', desk.up ? `Laptop: ${awake().toLowerCase()}.` : 'Still linked. It catches up later.', desk.up ? 'g' : 'y')
      + `<div class="card"><p>New floors from the laptop show up on this phone by themselves. Finished floors go back when you tap Done.</p></div>
        <div class="card"><b>Link code</b>${ui.code ? `<p><b class="code">${esc(desk.saved.code)}</b></p>` : ''}<p class="small">For another phone, or a new laptop. It opens every floor you put online, so treat it like a password.</p>${btn('showcode', ui.code ? 'Hide it' : 'Show it', 'plain')}</div><div class="grow"></div>`
      + btn(back, 'Done', 'main big') + links(link('unlink', 'Unlink this phone')));
    const looking = desk && !desk.closed, none = looking && desk.up && Date.now() - ui.asked > 6000;
    return page('Your laptop', back, '', '', banner('laptop', 'Link your laptop', 'Once for this phone.')
      + `<div class="field"><label for="deskcode">Link code</label><input type="text" id="deskcode" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" value="${esc(ui.typed || '')}"><p id="err" role="alert">${esc(ui.err || (none ? 'No laptop has that code. Check it, and that As-Built Helper says Running.' : ''))}</p></div>
        <p class="small gap">${looking && !none ? (desk.up ? 'Looking for your laptop...' : 'Waiting for a signal...') : 'On the laptop, double-click As-Built Helper. The code is under Phones. To read it off the screen, press and hold the box and pick Scan Text.'}</p><div class="grow"></div>${btn('linkgo', 'Link', 'main big')}`);
  },

  // This floor and the laptop: send it, and see that it got there.
  laptop() {
    const file = link('send', 'Send a file instead'), a = desk?.saved.asks[state.uid], n = Object.keys(state.results).length, left = c.notSentBack(state).length;
    if (!linked()) return page(state.name, 'floor', '', '', note() + banner('laptop', 'Send to laptop', 'By itself, with no files to move.')
      + `<div class="card"><h3>How it works</h3><p>Link this phone to your laptop once. After that, one tap sends a floor.</p><p>The laptop can be off. It gets the numbers when it wakes up.</p><p class="small">The floor is scrambled before it leaves this phone. Only your laptop and people with the floor's code can read it.</p></div><div class="grow"></div>` + btn('link', 'Link your laptop', 'main big') + btn('send', 'Send a file instead', 'wide low'));
    const row = (face, big, small) => `<li><span class="line"><span class="face">${esc(face)}</span><span>${esc(big)}<small>${esc(small)}</small></span></span></li>`;
    const others = crew() ? team.others().filter(p => p.rooms.length).map(p => row(initialOf(p.name), `${p.name} still has ${and(p.rooms.map(r => roomName(r)))}`, 'Numbers they have not shared yet come with your next send.')).join('') : '';
    if (!a || (a.got && left)) return page(state.name, 'floor', '', '', note() + banner('laptop', 'Send to laptop', a ? `${plural(left, 'number')} since the last time.` : `${plural(n, 'number')} measured.`)
      + `<ul class="who grow">${row(desk.up ? 'L' : '!', 'Laptop', desk.up ? `${awake()}. ${desk.ago() < AWAKE ? 'It gets this right away.' : 'It gets this when it wakes up.'}` : 'No signal here. This goes when there is one.')}${others}</ul>${team ? '' : '<p class="small gap">This puts the floor on the server, scrambled. To keep it off the internet, send a file instead.</p>'}` + btn('donego', 'Done, send to laptop', 'main big') + links(file));
    const waiting = a.sent ? 0 : team?.unsent(), soon = !a.slow && desk.ago() != null && desk.ago() < AWAKE;
    return page(state.name, 'floor', '', '', note() + (a.got ? banner('ok', 'On your laptop', `Saved ${clockTime(a.got.at)}.`, 'g') : a.sent ? banner('laptop', 'On the server', soon ? 'Your laptop is getting it.' : 'Waiting for your laptop.') : banner('warn', desk.up ? 'Sending...' : 'No signal', desk.up ? 'Keep the app open.' : 'Not sent yet. Nothing is lost.', 'y'))
      + `<ul class="who grow">${a.got ? row(a.got.total, a.got.total === 1 ? 'Number saved' : 'Numbers saved', `${a.got.added} new this time. Run abReceive in Rhino.`)
        : a.sent ? row('L', soon ? 'Laptop: on now' : `Laptop: last on ${ago(desk.ago() ?? 0)}`, soon ? 'This takes a few seconds.' : 'It gets this when it wakes up. You can close the app.') : row(waiting || n, 'Saved on this phone', 'It goes by itself once the app is open with a signal.')}${others}</ul>`
      + (a.got || a.sent ? '' : btn('deskretry', 'Try again', 'wide low')) + btn('floor', 'See the floor', 'main big') + links(file));
  },

  // Who else is on this floor, and the code to let someone in.
  share() {
    if (!crew()) return page(state.name, 'floor', '', '', banner('people', 'Measure together', 'Each person takes a different room.')
      + `<div class="card"><h3>How it works</h3><p>You get a code to send. Anyone with it gets this floor and shares what they measure.</p><p>Claim a room and it's locked for everyone else. That needs a signal. After that you can lose it and keep measuring.</p><p>Numbers go out by themselves. Tap Sync when you're done with a room.</p>
        <p class="small">The floor is scrambled before it leaves this phone. Only people with the code can read it.</p></div><div class="grow"></div>${btn('sharego', 'Share this floor', 'main big')}`);
    const list = team.others(), n = team.unsent();
    return page(state.name, 'floor', '', '', note() + banner(team.up ? 'people' : 'warn', team.up ? (list.length ? `${list.length + 1} people` : 'Sharing is on') : 'No signal', team.up ? (n ? `Sharing ${plural(n, 'number')}...` : 'Everything here is shared.') : n ? `${plural(n, 'number')} waiting to be shared.` : 'Nothing is waiting. Keep measuring.', team.up ? '' : 'y')
      + `<div class="card row"><div><b class="code">${esc(team.saved.code)}</b><p class="small">Anyone with this code can see and add to this floor.</p></div>${btn('sendcode', 'Send', 'main')}</div>
        <ul class="who grow"><li><span class="line">${initial(user().name)}<span>${esc(user().name)}<small>You${team.rooms().length ? `, with ${esc(and(team.rooms().map(r => roomName(r))))}` : ''}</small></span></span></li>${list.map(p => `<li><span class="line">${initial(p.name)}<span>${esc(p.name)}<small>${p.rooms.length ? `Has ${esc(and(p.rooms.map(r => roomName(r))))}` : 'No room'}, seen ${ago(p.ago)}</small></span></span></li>`).join('')}</ul>`
      + btn('floor', 'Done', 'main big') + links(link('stopshare', 'Stop sharing on this phone')));
  },

  // What the last Sync did, or why it hasn't gone through yet.
  sync() {
    const own = team.rooms(), going = team.saved.leaving, n = team.unsent(), r = team.saved.report, to = target(), name = l => and(l.map(x => roomName(x)));
    const row = (face, big, small, more = '') => `<li>${`<span class="line"><span class="face">${esc(face)}</span><span>${esc(big)}<small>${esc(small)}</small></span></span>`}${more}</li>`;
    const on = to === undefined ? btn('floor', 'See the floor', 'main big') : btn('room', `${begun(to, c.currentResults(state)) ? 'Keep going in' : 'Go to'} ${esc(roomName(to))}`, 'main big', `data-id="${esc(to || '')}"`), map = links(link('floor', 'Floor map'));
    if (going && !team.up) {
      const free = own.filter(x => t.section(x) in going);
      return page(state.name, 'floor', '', '', note() + banner('warn', 'No signal', 'Not synced yet. Nothing is lost.', 'y') + `<ul class="who">${row(n, n === 1 ? 'Number waiting' : 'Numbers waiting', 'Saved on this phone.')}
        ${own.length ? row(own.length, `${name(own)} ${own.length > 1 ? 'stay' : 'stays'} yours`, free.length ? `Lets go of ${name(free)} when this goes through.` : 'You can keep measuring there.') : ''}</ul>
        <p class="small gap">This syncs by itself once there's a signal and the app is open.</p><div class="grow"></div>` + btn('retry', 'Try again', 'wide low') + on + map);
    }
    if (going || !r) return page(state.name, 'floor', '', '', note() + banner('people', going ? 'Syncing...' : 'Not synced yet', going ? 'Sending your numbers and getting theirs.' : 'Sync when you finish a room.') + '<div class="grow"></div>' + on + map);
    const from = Object.entries(r.news).sort((a, b) => b[1].n - a[1].n), where = x => and([...new Set(x.shots.flatMap(m => { const s = c.getShot(state, m); return s ? s.rooms.length ? s.rooms.slice(0, 1) : [s.room || null] : []; }))].map(x => roomName(x)));
    return page(state.name, 'floor', '', '', note() + banner('ok', 'Synced', `Your numbers are in, ${clockTime(r.at)}.`, 'g') + `<ul class="who grow">
      ${row(r.out, `${r.out === 1 ? 'Number' : 'Numbers'} sent`, r.out ? 'All of yours are on the server.' : 'Nothing new since the last sync.')}
      ${from.map(([who, x]) => row(x.n, `New from ${who || 'before sharing'}`, where(x))).join('')}
      ${r.freed.length ? row(initialOf(name(r.freed)), `Let go of ${name(r.freed)}`, `Anyone can claim ${r.freed.length > 1 ? 'them' : 'it'} now.`) : ''}
      ${own.map(x => row(initialOf(roomName(x)), `Kept ${roomName(x)}`, team.done(x) ? 'Finished. Sync again to let go.' : `${plural(c.shotsToAsk(state, x).length, 'shot')} left.`, btn('letgo', 'Let go', 'plain', `data-room="${esc(x || '')}"`))).join('')}</ul>` + on + map);
  },

  // The whole floor: what's done, what's next, and how to get there.
  floor() {
    const results = c.currentResults(state), all = places(), left = all.reduce((n, r) => n + c.shotsToAsk(state, r, results).length, 0);
    const did = all.reduce((n, r) => n + shown(r, results).filter(m => m in results).length, 0), to = target(), unsent = c.notSentBack(state).length, taken = to === undefined && left;
    const bar = `<div class="seg" aria-hidden="true"><i class="d" data-grow="${did}"></i><i data-grow="${left}"></i></div>`;
    const here = state.at in state.rooms ? state.at : null, started = to !== undefined && begun(to, results);
    const way = here && to && to !== here ? w.path(state, here, to) : null, mid = way ? stops(here, way).slice(0, -1) : [];
    const ban = taken ? banner('lock', 'Others have the rest', 'Every room left has someone in it.', 'k') : to === undefined ? banner('ok', 'All measured', 'Send it to the laptop.', 'g')
      : banner('walk', started ? roomName(to) : `${roomName(to)} is next`, started ? `${plural(c.shotsToAsk(state, to, results).length, 'shot')} left here.` : !to ? 'Before you go in.' : mid.length ? `Through ${mid.map(x => roomName(x)).join(', then ')}.` : way ? `Through the door from ${roomName(here)}.` : 'Start here.');
    const fix = all.find(r => !blocked(r) && recheck(r, results).length), n = fix !== undefined && recheck(fix, results).length;
    return page(state.name, 'home', left ? `${left} left` : 'Done', bar, note() + askCard() + ban + area('floor') + teamCard()
      + (team?.asked().length ? '' : n ? `<div class="card row">${dot(all.indexOf(fix) + (all[0] === null ? 0 : 1) || '!', 'w')}<div><b>${esc(roomName(fix))}</b><p class="small">${plural(n, 'number')} to recheck</p></div>${btn('list', 'Go', 'plain', `data-room="${esc(fix || '')}"`)}</div>`
        : all[0] === null && to !== null && !blocked(null) && c.shotsToAsk(state, null, results).length ? `<div class="card row"><div><b>Outside</b><p class="small">${plural(c.shotsToAsk(state, null, results).length, 'shot')} left</p></div>${btn('room', 'Go', 'plain', 'data-id=""')}</div>` : '')
      + (taken ? btn('share', "See who's where", 'main big') : to === undefined ? btn('done', 'Done, send to laptop', 'main big') : btn('room', started ? 'Keep going' : to ? `Go to ${esc(roomName(to))}` : 'Go outside', 'main big', `data-id="${esc(to || '')}"`))
      + links(link('list', 'Room list'), HOST ? link('share', crew() ? `People (${team.others().length + 1})` : 'Share') : '', to === undefined && !taken ? '' : link('laptop', unsent && !crew() ? `Send to laptop (${unsent})` : 'Send to laptop'), link('settings', 'Settings')));
  },

  // One room: where to start, how far along you are, or that it's done.
  room() {
    const r = ui.room || null, results = c.currentResults(state), all = shown(r, results), left = asks(r, results), did = all.length - left.length;
    const lock = blocked(r);
    if (lock) return lockedRoom(r, lock, results, all, left);
    const drop = crew() && mine(r) && left.length ? link('letgo', 'Let go') : '', more = link('list', 'All shots', 'data-room=""') + drop, sync = crew() && mine(r), name = roomName(r), bar = steps(all, results, left[0]);
    if (!left.length) {
      const bad = r ? c.troubles(state, r, results) : [], low = recheck(r, results).length, n = next(r), skips = all.filter(m => results[m].value_in == null).length;
      const add = bad.length ? (bad[0].kind === 'leaning' ? `Corners look ${c.fmt(bad[0].gap)} out of square.` : `Walls are ${c.fmt(bad[0].gap)} apart.`) : skips ? `${plural(all.length - skips, 'shot')} measured, ${skips} skipped.` : r ? `All ${all.length} measured. Walls add up.` : `${plural(all.length, 'shot')} measured.`;
      return page(name, 'floor', '', bar, note() + (bad.length ? banner('warn', 'Check the walls', add, 'y') : banner('ok', `${name} done`, add, 'g')) + area('done', saved(), 'over')
        + (bad.length || low ? `<div class="card row">${dot('!', 'w')}<div><b>${bad.length ? (bad[0].kind === 'leaning' ? 'Could be real in an old house' : "Walls don't add up") : plural(low, 'number') + ' to recheck'}</b><p class="small">${bad.length ? why(bad[0]) : Object.keys(c.clashes(state)).some(m => all.includes(m)) ? 'Two people got different numbers.' : 'Rated low, or far from the drawing.'}</p></div>${btn('list', 'Fix', 'plain', `data-room="${esc(r || '')}"`)}</div>` : '')
        + (n !== undefined ? `<div class="card row">${dot(n ? w.floorOrder(state).indexOf(n) + 1 : '', '')}<div><b>Next: ${esc(roomName(n))}, ${plural(c.shotsToAsk(state, n, results).length, 'shot')}</b><p class="small">${team?.has_room(n) ? 'Yours already. ' : ''}${esc(wayText(r, n))}</p></div></div>${sync ? btn('syncnext', `Sync and go ${n ? `to ${esc(roomName(n))}` : 'outside'}`, 'main big') + btn('nextroom', `Go ${n ? `to ${esc(roomName(n))}` : 'outside'}, sync later`, 'wide low') : btn('nextroom', `Go to ${esc(n ? roomName(n) : 'the outside')}`, 'main big')}` : sync ? btn('sync', 'Sync', 'main big') + btn('floor', 'See the floor', 'wide low') : btn('floor', 'See the floor', 'main big'))
        + (crew() ? '' : btn('laptop', 'Send to laptop', 'wide low')) + links(more, crew() ? link('laptop', 'Send to laptop') : ''));
    }
    if (begun(r, results) || (did && !r)) return page(name, 'floor', `${left.length} left`, bar, note() + banner('walk', 'Keep going', `${did} done, ${left.length} to go.`) + area('going', saved(), 'over') + claimBtn(r, 'Next shot') + links(more));
    if (!r) return page(name, 'floor', `${left.length} left`, bar, note() + banner('walk', 'Outside first', 'It saves shots inside.') + area('going')
      + `<div class="card row"><b class="num">${left.length}</b><div>${left.length === 1 ? 'shot' : 'shots'} along the outside.<p class="small">Can't get to it? Skip it and the app asks for other shots.</p></div></div>` + claimBtn(null, 'Start') + links(more));
    const e = w.entry(state, r), extra = c.shotCount(state, r, results)[1];
    return page(name, 'floor', `${left.length} left`, bar, note() + banner('walk', 'Start at A', e ? 'On your left as you walk in.' : 'The corner marked on the map.') + area('start')
      + `<div class="card row"><b class="num">${left.length}</b><div>${left.length === 1 ? 'shot' : 'shots'}${e ? ', ending back at this door' : ''}.<p class="small">Keep the wall on your left. Measure above the baseboard.${extra ? ` Up to ${extra} more if something looks off.` : ''}</p></div></div>`
      + claimBtn(r, "I'm at A") + links(w.doors(state, r).length > 1 ? link('door', 'I came in another way') : '', more));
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
        <p class="small">${blocked(r) ? `In use by ${esc(blocked(r).name)}. You can look, but not measure.` : mine(r) ? 'Tap one to measure or fix it.' : 'Claim this room to measure or fix one.'}</p><ul class="list">${all.map(m => shotRow(m, results, r, !!blocked(r))).join('')}</ul>${mine(r) ? btn('add', 'Add a shot', 'wide') : ''}</main>`;
    }
    return head('Room list', 'floor') + `<main>${note()}${saved()}${crew() ? `<div class="card"><b>${team.rooms().length} of ${t.MOST} rooms claimed</b><p class="small">${team.up ? full() ? "That's the most. Sync or let go of one to claim another." : 'Losing signal soon? Claim the next few rooms before you go.' : 'No signal, so no new rooms. The ones you have stay yours.'}</p></div>` : ''}${places().map(p => {
      const n = c.shotCount(state, p, results), did = shown(p, results).filter(m => m in results);
      return `<ul class="list"><li class="${crew() ? 'pair' : ''}"><button type="button" class="room" data-act="room" data-id="${esc(p || '')}"><span>${esc(roomName(p))}${blocked(p) ? ` <span class="small">In use by ${esc(blocked(p).name)}</span>` : ''}</span><b class="${n[0] ? '' : 'good'}">${n[0] ? (did.length ? `${n[0]} left` : plural(n[0], 'shot')) : 'Done'}</b>${n[0] && n[1] ? `<span class="sub">up to ${n[1]} more if something looks off</span>` : ''}</button>${crew() ? rowBtn(p, n[0]) : ''}</li>${did.map(m => shotRow(m, results, p, !!blocked(p))).join('')}</ul>`;
    }).join('')}</main>`;
  },

  settings() {
    const opt = (key, list) => list.map(v => `<option value="${v}" ${c.setting(state, key) === v ? 'selected' : ''}>${c.fmt(v)}</option>`).join('');
    const with_ = (key, list) => [...new Set([...list, c.setting(state, key)])].sort((a, b) => a - b);
    const gaps = Object.values(state.results).map(r => r.gap_in).filter(g => g != null && g <= 2).sort((a, b) => a - b);
    return head('Settings', 'floor') + `<main>${note()}
      <div class="card row">${initial(user()?.name || '?')}<div><b>${esc(user()?.name || 'No name yet')}</b><p class="small">Measuring on this phone. To change it, go back to Your floors.</p></div></div>
      <div class="card row"><div><b>Sound</b><p class="small">One sound for saved, another for a number that looks off. Your phone's silent switch can mute it.</p></div>${btn('sound', soundOn() ? 'On' : 'Off', soundOn() ? 'main' : '')}</div>
      ${HOST ? `<div class="card row"><div><b>Laptop</b><p class="small">${linked() ? esc(`Linked. ${awake()}.`) : 'Not linked. Link it and floors go back and forth by themselves.'}</p></div>${btn('link', linked() ? 'Show' : 'Link')}</div>` : ''}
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
// A room someone else is in: look, don't touch.
function lockedRoom(r, l, results, all, left) {
  const n = next(r), name = roomName(r), go = n === undefined ? btn('floor', 'See the floor', 'main big') : btn('nextroom', `Go to ${esc(n ? roomName(n) : 'the outside')}`, 'main big');
  const card = (t, p, more = '') => `<div class="card row">${initial(l.name)}<div><b>${esc(t)}</b><p class="small">${esc(p)}</p></div>${more}</div>`;
  const what = !l.sure ? card(`${l.name} had this room`, `Last checked ${ago(l.ago)}. You need a signal to see if it's free.`)
    : l.quiet ? card(`${l.name} went quiet`, `Last seen ${ago(l.ago)}. Anything they haven't shared is still on their phone.`, btn('take', claiming !== undefined ? 'Asking...' : 'Take over', 'plain'))
      : card(`${l.name} has this room`, askText(r, l));
  return page(name, 'floor', left.length ? `${left.length} left` : 'Done', steps(all, results), note() + banner('lock', `In use by ${l.name}`, 'You can look, but not measure.', 'k') + area('look') + what + askBtn(r, l) + go + links(link('list', 'See the numbers', 'data-room=""'), link('floor', 'Floor map')));
}
const initialOf = n => [...n][0].toUpperCase();
// In the room list: take or drop a room without going in.
function rowBtn(r, left) {
  const at = `data-room="${esc(r || '')}" aria-label="`, name = esc(roomName(r));
  if (team.has_room(r)) return btn('letgo', 'Let go', 'plain', `${at}Let go of ${name}"`);
  if (blocked(r) || !left) return '';
  return claiming === r ? btn('no', 'Claiming...', 'plain', 'disabled') : team.up && !full() || team.kept(r) ? btn('hold', 'Claim', '', `${at}Claim ${name}"`) : '';
}
const AGAIN = 5 * 60000;  // after a "not yet", wait this long before asking again
function askText(r, l) {
  const a = team.myAsk(r);
  if (!a) return `Seen ${ago(l.ago)}. It opens up when they let go of it, or after an hour with no word.`;
  return a.no ? `${l.name} said not yet, ${ago(team.now() - a.no)}. You'll be told when it's free.` : `You asked ${ago(team.now() - a.at)}. ${l.name} sees it when their app is open with a signal.`;
}
function askBtn(r, l) {
  const a = team.myAsk(r);
  if (!l.sure || l.quiet) return '';
  return !a ? btn('askroom', 'Ask for this room', 'wide low') : a.no && team.now() - a.no > AGAIN ? btn('askroom', 'Ask again', 'wide low') : btn('unask', 'Stop asking', 'wide low');
}
async function askFor(room) {
  const at = team, ok = await at.askFor(room);
  if (team !== at) return;
  if (!ok) flash = "Couldn't reach the server. Try again when you have a signal.";
  render();
}
function askCard() {
  const q = team?.asked()[0], n = q && c.shotsToAsk(state, q.room).length;
  return q ? `<div class="card asks"><div class="row">${initial(q.name)}<div><b>${esc(q.name)} asks for ${esc(roomName(q.room))}</b><p class="small">${n ? `You have ${plural(n, 'shot')} left there.` : 'You finished it.'}</p></div></div><div class="two">${btn('notyet', 'Not yet')}${btn('give', 'Sync and let go', 'main')}</div></div>` : '';
}
// Everything measured so far is final once you sync, so there's nothing left to undo.
function sync(also) { undo = null; team.finish(also); }
function teamCard() {
  if (!crew()) return '';
  const own = team.rooms(), fin = doneRooms(), n = team.unsent(), at = team.saved.report?.at, name = l => and(l.map(r => roomName(r)));
  const big = !team.up ? 'No signal' : team.saved.leaving ? 'Syncing...' : at ? `Synced ${clockTime(at)}` : 'Not synced yet';
  const small = !team.up ? `${n ? `${plural(n, 'number')} waiting. ` : ''}${own.length ? `${name(own)} ${own.length > 1 ? 'stay' : 'stays'} yours.` : n ? '' : 'Nothing to send.'}`
    : fin.length ? `${name(fin)} ${fin.length > 1 ? 'are' : 'is'} done. Sync to let go of ${fin.length > 1 ? 'them' : 'it'}.` : n ? `Sharing ${plural(n, 'number')}...` : own.length ? `${name(own)} ${own.length > 1 ? 'are' : 'is'} yours.` : 'Claim a room to measure in it.';
  return `<div class="card row"><span class="face">${team.up ? initialOf(user().name) : '!'}</span><div><b>${esc(big)}</b><p class="small">${esc(small)}</p></div>${btn('sync', 'Sync', fin.length ? 'main' : '')}</div>`;
}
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
      const l = blocked(r), me = team?.has_room(r);
      rooms[r] = l ? { n: i + 1, state: 'lock', note: `In use by ${l.name}`, short: l.name } : { n: i + 1, state: r === to ? 'next' : fix ? 'fix' : left ? 'todo' : 'done', note: fix && r !== to ? `${fix} to recheck` : left ? (did ? `${left} left` : plural(left, 'shot')) : 'done' };
      if (me && !l) Object.assign(rooms[r], { note: `Yours, ${rooms[r].note}`, short: 'Yours' });
    });
    const here = state.at in state.rooms ? state.at : null;
    return d.floorMap(state, rooms, W, H, here, here && to && to !== here ? w.path(state, here, to) : null);
  },
  look(W, H) {
    const r = ui.room || null;
    return d.roomMap(state, { W, H, rooms: r ? [r] : w.roomIds(state), up: [0, 1], results: c.currentResults(state), names: true });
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
  for (const e of document.querySelectorAll('.gl')) { e.classList.remove('wrap'); for (const z of [32, 28, 24]) { e.style.fontSize = z + 'px'; if (e.scrollWidth <= e.clientWidth) break; } if (e.scrollWidth > e.clientWidth) e.classList.add('wrap'); }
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
  const has = r => c.shotsToAsk(state, r).length && !blocked(r), all = places();
  if (all.includes(state.at) && has(state.at)) return state.at;
  const own = all.find(r => team?.has_room(r) && has(r));
  if (own !== undefined) return own;
  return all.includes(state.at) ? next(state.at) : all.find(has);
}
function next(r) {
  const p = places(), i = p.indexOf(r);
  const open = [...p.slice(i + 1), ...p.slice(0, i)].filter(x => c.shotsToAsk(state, x).length && !blocked(x)), own = open.find(x => team?.has_room(x));
  return own !== undefined ? own : open[0];  // rooms you already have come first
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
  return mid.length ? `Through ${mid.map(x => roomName(x)).join(', then ')}. Start on your left.` : 'Through this door. Start on your left.';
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
function openShot(id, room, from) {
  if (!mine(room || null)) { flash = blocked(room || null) ? '' : 'Claim this room first.'; return go('room', { room }); }
  team?.stay(room || null);
  go('shot', { shot: id, room, from });
}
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
  const res = c.addResult(state, id, result, tries, user());
  delete state.drafts[id];
  state.at = room;
  if (room && !state.entry?.[room] && w.entry(state, room)) state.entry = { ...state.entry, [room]: w.entry(state, room).id };
  saveFloor();
  const extra = c.shotsToAsk(state, room).filter(m => !before.includes(m)).length;
  undo = { uid: state.uid, shot: id, room, from: ui.from, one: ui.one, res, added, draft: was, screen: result.value == null ? 'shot' : 'rate', until: Date.now() + UNDO_MS,
    text: result.value == null ? 'Skipped' : c.fmt(result.value), note: extra ? `${result.value == null ? '' : 'saved, '}${plural(extra, 'extra shot')} added` : result.value == null ? ' ' : 'saved' };
  clearTimeout(clock);
  clock = setTimeout(() => { team?.kick(0); if (undo && !undoing()) { undo = null; if (['shot', 'room', 'list'].includes(ui.screen) && !dialog) render(); } }, UNDO_MS + 30);
  play(true);
  advance(id);
}
function fail(text) { ui.err = text; render(); }

const actions = {
  home() { if (team && !team.state) { team.close(); team = null; } state = null; go('home'); },
  floor(x) {
    if (x.id) { state = team?.state?.uid === x.id ? team.state : read(FLOOR + x.id); openTeam(); }
    if (!state) return go('home');
    go('floor');
  },
  room(x) { const room = 'id' in x ? x.id || null : ui.room || null; if (!blocked(room)) arrive(room); go('room', { room }); },
  nextroom() { const room = next(ui.room || null); arrive(room); go('room', { room }); },
  take() { claim(ui.room || null, render); },
  letgo(x) {
    const room = 'room' in x ? x.room || null : ui.room || null, n = c.shotsToAsk(state, room).length;
    undo = null; team.letGo(room); flash = `Let go of ${roomName(room)}.${n ? ` ${plural(n, 'shot')} left there.` : ''}`; render();
  },
  hold(x) { claim(x.room || null, () => { flash = `${roomName(x.room || null)} is yours.`; render(); }); },
  claims() { go('list', { one: false }); },
  sync() { sync(); go('sync'); },
  syncnext() {
    const was = roomName(ui.room || null), room = next(ui.room || null);
    sync(); arrive(room);
    flash = team.up ? `Syncing. Then ${was} is open to others.` : `No signal. ${was} stays yours until it can sync.`;
    go('room', { room });
  },
  askroom() { askFor(ui.room || null); },
  async unask() { const r = ui.room || null; team.stopAsking(r); render(); },
  asked() {
    const q = team.asked()[0], n = q && c.shotsToAsk(state, q.room).length;
    if (q) ask(`${q.name} asks for ${roomName(q.room)}`, n ? `You have ${plural(n, 'shot')} left there. What you measured is kept either way.` : 'You finished it.', 'Sync and let go', () => actions.give(), 'Not yet', () => actions.notyet());
  },
  freed() { tellFree(); },
  notyet() { const q = team.asked()[0]; if (q) team.notYet(q); render(); },
  give() { const q = team.asked()[0]; if (!q) return render(); sync(q.room); go('sync'); },
  people() { go('user', { edit: undefined }); },
  adduser() { go('user', { edit: 'new' }); },
  rename(x) { go('user', { edit: x.id }); },
  pick(x) { put(KEY + 'people', { ...people(), now: x.id }); renamed(); render(); },
  saveuser() {
    const p = people(), name = $('who').value.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
    ui.typed = $('who').value;
    if (!name) return fail('Type a name first.');
    if (p.list.some(x => x.id !== ui.edit && x.name.toLowerCase() === name.toLowerCase())) return fail('That name is already on this phone.');
    const old = p.list.find(x => x.id === ui.edit), id = old ? old.id : c.uid();
    if (old) old.name = name; else { p.list.push({ id, name }); p.now = id; }
    put(KEY + 'people', p); renamed(); p.list.length > 1 || old ? actions.people() : actions.home();
  },
  join() { go('join'); },
  joingo() {
    const typed = $('code').value, code = t.cleanCode(typed);
    ui.typed = typed;
    if (!code) return fail("That code isn't right. It has 25 letters and numbers.");
    document.activeElement?.blur();
    team?.leave();
    team = startTeam(null, { code }); ui.err = ''; ui.asked = Date.now();
    setTimeout(() => { if (ui.screen === 'join') refresh(); }, 6100);
    render();
  },
  share() { go('share'); },
  sharego() {
    if (team) { team.saved.solo = false; put(TEAM + state.uid, team.saved); return render(); }  // already on the server for the laptop
    const saved = { code: t.newCode() }; put(TEAM + state.uid, saved); team = startTeam(state, saved); render();
  },
  async sendcode() {
    const code = team.saved.code;
    try {
      if (navigator.share) await navigator.share({ text: code });
      else { await navigator.clipboard.writeText(code); flash = 'Code copied.'; render(); }
    } catch (e) { if (e.name !== 'AbortError') ask('Your code', code); }
  },
  stopshare() {
    const n = team.unsent();
    ask('Stop sharing on this phone?', `${n ? `${plural(n, 'number')} from this phone ${n === 1 ? "hasn't" : "haven't"} been shared yet. ` : ''}This phone stops getting updates. Your measurements stay here, and what's shared stays with the others.`, 'Stop', () => {
      const old = team; team = null; old.leave(); localStorage.removeItem(TEAM + state.uid); go('floor');
    });
  },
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
  start() { claim(ui.room || null, () => openShot(asks(ui.room || null)[0], ui.room, 'room')); },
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
    const r = c.addReading(state, id, c.readEntry(entryOf(e)).value, e.rating, user()), tries = [...e.tries, r];
    accept(id, j.accept || { ...tries[e.use ?? tries.length - 1], status: j.ask === 'again' ? 'kept_miss' : 'picked' }, tries, was, r.id);
  },
  again() {
    const id = ui.shot, e = draft(id);
    if (!e.rating && judge(id, e).ask) return fail('Tap 1 to 5 first.');  // it still counts toward "same number twice"
    const tries = e.rating ? [...e.tries, c.addReading(state, id, c.readEntry(entryOf(e)).value, e.rating, user())] : e.tries;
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
  // ---- the laptop ----
  laptop() { if (HOST) go('laptop'); else actions.send(); },
  done() { if (!HOST) actions.send(); else if (linked() && team) sendDone(); else go('laptop'); },
  donego() { sendDone(); },
  deskretry() { desk.retry(); team?.link?.retry?.(); team?.kick(0); render(); },
  link() { go('link', { back: ui.screen, typed: '', err: '', code: false }); },
  showcode() { ui.code = !ui.code; render(); },
  linkgo() {
    const typed = $('deskcode').value, code = t.cleanCode(typed);
    ui.typed = typed;
    if (!code) return fail("That code isn't right. It has 25 letters and numbers.");
    document.activeElement?.blur();
    desk?.close(); desk = startDesk({ code }); ui.err = ''; ui.asked = Date.now();
    setTimeout(() => { if (ui.screen === 'link' && !linked()) refresh(); }, 6100);
    render();
  },
  unlink() { ask('Unlink this phone?', 'Finished floors stop going to the laptop by themselves. Everything on this phone and on the laptop stays.', 'Unlink', () => { desk.close(); desk = null; localStorage.removeItem(DESK); go('home'); }); },
  fetch(x) { desk.want(x.id); render(); },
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
      'Remove', () => { const old = team; team = null; old?.leave(); localStorage.removeItem(TEAM + state.uid); localStorage.removeItem(FLOOR + state.uid); actions.home(); });
  },
  retry() { team.finish(); render(); },
  update() { update.postMessage('update'); },
  no() { const f = dialog?.no; dialog = null; f ? f() : render(); },
  yes() { const f = dialog.yes; dialog = null; f ? f() : render(); },
};
function ask(title, body, label, yes, other, no) { dialog = { title, body, label, yes, other, no }; render(); }
function renamed() { if (desk) { desk.me.name = user().name; desk.met = false; desk.kick(0); } if (team) { team.me.name = user().name; team.beat = 0; team.kick(0); } }
function load(msg) {
  c.check(msg);
  const have = team?.state?.uid === msg.floor ? team.state : read(FLOOR + msg.floor), { state: s, older } = c.openOnPhone(have, msg);
  if (team?.state?.uid === s.uid) { team.state = s; put(FLOOR + s.uid, s); }  // same shared floor, newer file
  state = s; openTeam(); saveFloor();
  flash = older ? `Kept version ${s.version}. That file is older.` : have ? 'Updated. Everything you measured is still here.' : flash;
  go('floor');
}

// ---- wiring ----
function render() {
  if (!['home', 'user', 'join', 'link'].includes(ui.screen) && !state) ui = { screen: 'home' };
  if (['home', 'share', 'link', 'laptop'].includes(ui.screen) && !user()) ui = { screen: 'user' };
  if (['join', 'link', 'laptop'].includes(ui.screen) && !HOST) ui = { screen: 'home' };
  if (state) state.drafts ||= {};
  if (ui.room && !state?.rooms[ui.room]) ui.room = null;
  if (['shot', 'rate'].includes(ui.screen) && !shown(ui.room || null).includes(ui.shot)) ui = { screen: 'floor', uid: state.uid };
  if (['shot', 'rate', 'add'].includes(ui.screen) && !mine(ui.room || null)) ui.screen = 'room';
  if (ui.screen === 'rate' && c.readEntry(entryOf(draft(ui.shot))).error) ui.screen = 'shot';
  $('app').innerHTML = screens[ui.screen]();
  paint();
  $('over').innerHTML = dialog ? `<div class="modal"><div role="alertdialog" aria-modal="true" aria-labelledby="dt"><h2 id="dt">${esc(dialog.title)}</h2><p>${esc(dialog.body)}</p>
    <div class="two">${dialog.yes ? btn('no', esc(dialog.other || 'Cancel')) + btn('yes', esc(dialog.label), dialog.other ? 'main' : '') : btn('no', 'OK', 'main')}</div></div></div>` : '';
}
// News from other phones redraws the screen, but never under a finger or while someone is typing a name.
let down = false, due = false;
function refresh() {
  if (down || ['INPUT', 'SELECT'].includes(document.activeElement?.tagName)) { due = true; return; }
  due = false; const y = scrollY, told = document.querySelector('.told p')?.textContent;
  if (told && !flash) flash = told;
  render(); scrollTo(0, y);
}
addEventListener('pointerdown', () => { down = true; });
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { down = false; if (due) refresh(); }, 60));
document.addEventListener('focusout', () => setTimeout(() => { if (due) refresh(); }, 60));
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
  if (e.key === 'Enter' && ['who', 'code', 'deskcode'].includes(e.target.id)) { e.preventDefault(); return { who: actions.saveuser, code: actions.joingo, deskcode: actions.linkgo }[e.target.id](); }
  if (ui.screen !== 'shot' || dialog || e.metaKey || e.ctrlKey || e.altKey) return;
  const feet = draft(ui.shot).step === 'ft';
  if (feet && /^[0-9]$/.test(e.key)) actions.key({ k: e.key }); else if (feet && e.key === 'Enter' && document.activeElement === document.body) actions.feet(); else if (e.key === 'Backspace') actions.del(); else return;
  e.preventDefault();
});

// Pick up exactly where the app was closed.
const old = read(KEY + 'ui');
if (old && old.uid) { state = read(FLOOR + old.uid); if (state) ui = old; }
if (HOST && read(DESK)?.code) desk = startDesk(read(DESK));
openTeam();
render();
setInterval(() => { if ((team || desk) && ['floor', 'room', 'share', 'sync', 'home', 'link', 'laptop'].includes(ui.screen) && !dialog && !undoing()) refresh(); }, 60000);  // keeps "seen 3 min ago" true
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
