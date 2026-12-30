// Every picture in the app. All of them look straight down on the plan. Each returns SVG text sized in screen pixels.
import * as w from './walk.js';
import { fmt, getShot } from './core.js';

const V = n => `var(--${n})`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, x => `&#${x.charCodeAt(0)};`);
const wide = (t, z) => t.length * z * 0.56;
const svg = (W, H, body, name) => `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)}">${body}</svg>`;
const text = (p, s, c, z, halo) => `<text x="${p[0]}" y="${p[1]}" fill="${V(c)}" font-size="${z}"${halo ? ` stroke="${V(halo)}" stroke-width="5" paint-order="stroke" stroke-linejoin="round"` : ''}>${esc(s)}</text>`;
const line = (a, b, c, k, more = '') => `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="${V(c)}" stroke-width="${k}" stroke-linecap="round" ${more}/>`;
const pin = (p, t, r = 14, c = 'main') => `<circle cx="${p[0]}" cy="${p[1]}" r="${r}" fill="${V(c)}" stroke="${V('bg')}" stroke-width="${r > 8 ? 3 : 0}"/>${t ? text(p, t, c === 'main' ? 'on-main' : 'bg', r + 2) : ''}`;
const dash = pts => `<path d="M${pts.map(p => p.join(' ')).join('L')}" fill="none" stroke="${V('main')}" stroke-width="3.5" stroke-dasharray="1 8" stroke-linecap="round" stroke-linejoin="round"/>` + arrow(pts);
function arrow(pts, c = 'main') {
  const [a, b] = pts.slice(-2), t = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
  return `<path transform="translate(${b[0]} ${b[1]}) rotate(${t})" d="M-2 -8l12 8-12 8z" fill="${V(c)}"/>`;
}
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const gap = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// Fits points into a box with `up` pointing up the screen. Returns a function from inches to pixels.
function fit(pts, up, W, H, [l, t, r, b]) {
  const n = Math.hypot(...up) || 1, u = [up[0] / n, up[1] / n], turn = p => [p[0] * u[1] - p[1] * u[0], -(p[0] * u[0] + p[1] * u[1])];
  const q = pts.map(turn), xs = q.map(p => p[0]), ys = q.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min((W - l - r) / (x1 - x0 || 1), (H - t - b) / (y1 - y0 || 1));
  const X = p => { const s = turn(p); return [l + (W - l - r) / 2 + (s[0] - (x0 + x1) / 2) * k, t + (H - t - b) / 2 + (s[1] - (y0 + y1) / 2) * k]; };
  X.k = k;
  return X;
}
const outline = (state, room, X) => {
  let d = '';
  for (const sid of state.rooms[room].segs) d += (d ? 'L' : 'M') + wallPath(state, sid, X).slice(1);
  return d + 'Z';
};
function wallPath(state, sid, X) {
  const s = state.segments[sid], [a, b] = w.segEnds(state, sid), A = X(a), B = X(b);
  if (!s.mid) return `M${A[0]} ${A[1]}L${B[0]} ${B[1]}`;
  const m = w.at(state, s.mid), q = X([2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2]);
  return `M${A[0]} ${A[1]}Q${q[0]} ${q[1]} ${B[0]} ${B[1]}`;
}
const corners = (state, rooms) => rooms.flatMap(r => state.rooms[r].segs.flatMap(s => {
  const e = state.segments[s]; return [w.at(state, e.from), w.at(state, e.to), ...(e.mid ? [w.at(state, e.mid)] : [])];
}));

// ---- the room map ----
// o: rooms, up, W, H, margins, results, now {a, b}, ghost (next wall), doorText {opening: text}, walkTo, small
export function roomMap(state, o) {
  const { W, H, rooms, small } = o, pad = o.margins || (small ? [10, 9, 10, 9] : [50, H < 160 ? 28 : 30, 50, H < 160 ? 28 : 30]), tight = H - pad[1] - pad[3] < 145, all = corners(state, rooms), extra = o.now?.a ? [o.now.a, o.now.b] : [];
  const X = fit([...all, ...extra], o.up, W, H, pad);
  const boxes = [], hit = (p, a, b) => boxes.some(q => Math.abs(q[0] - p[0]) < q[2] + a && Math.abs(q[1] - p[1]) < q[3] + b);
  const inside = (p, a, b) => p[0] - a > 0 && p[0] + a < W && p[1] - b > 0 && p[1] + b < H;
  const label = (p, t, c, z, must) => { const a = wide(t, z) / 2, b = z * 0.6; if (!must && (hit(p, a, b) || !inside(p, a, b))) return ''; boxes.push([p[0], p[1], a, b]); return text(p, t, c, z, 'panel'); };
  let s = '', top = '';
  for (const r of rooms) s += `<path d="${outline(state, r, X)}" fill="${V('panel')}"/>`;
  const wall = {};
  for (const [m, x] of Object.entries(state.shots)) if (x.kind === 'wall' && !x.retired) wall[x.seg] = o.results?.[m];
  if (o.now?.a && !small) for (let i = 0; i <= 8; i++) boxes.push([...mix(X(o.now.a), X(o.now.b), i / 8), i % 8 ? 8 : 18, i % 8 ? 8 : 18]);
  for (const r of rooms) {
    const segs = state.rooms[r].segs;
    segs.forEach((sid, i) => {  // solid behind a bump
      if (w.bump(state, r, sid) !== 'front' || small) return;
      const n = segs.length, pts = [w.segEnds(state, segs[(i + n - 1) % n])[0], ...w.segEnds(state, sid), w.segEnds(state, segs[(i + 1) % n])[1]].map(X);
      s += `<path d="M${pts.map(p => p.join(' ')).join('L')}Z" fill="${V('line')}"/>`;
      const c = [0, 1].map(j => pts.reduce((t, p) => t + p[j], 0) / 4), out = w.outward(state, sid), big = Math.min(gap(pts[0], pts[1]), gap(pts[1], pts[2])) > 24 && gap(pts[1], pts[2]) > 38;
      const p = big ? c : (() => { const a = X([0, 0]), b = X(out), k = gap(a, b), m = mix(pts[1], pts[2], 0.5), u = [(a[0] - b[0]) / k, (a[1] - b[1]) / k]; return [m[0] + u[0] * 26, m[1] + u[1] * 14]; })();
      if (!tight) top += label(p, 'bump', 'mute', 15);
    });
  }
  // would a number here end up under the blue line of the shot you're on?
  const cut = o.now?.a && [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1].map(f => mix(X(o.now.a), X(o.now.b), f));
  const under = (q, half) => cut && cut.some((p, i) => i && [0, .25, .5, .75, 1].some(f => { const m = mix(cut[i - 1], p, f); return Math.abs(m[0] - q[0]) < half + 5 && Math.abs(m[1] - q[1]) < 18; }));
  let walls = '', vals = '';
  for (const r of rooms) for (const sid of state.rooms[r].segs) if (!state.segments[sid].missing) {
    const v = wall[sid], did = v && v.value_in != null, c = did ? 'good' : v ? 'warn' : 'door';
    walls += `<path d="${wallPath(state, sid, X)}" fill="none" stroke="${V(c)}" stroke-width="${small ? 2.5 : did || v ? 6 : 4}" stroke-linecap="round" ${v ? '' : 'opacity=".75"'}/>`;
    if (!did || small || tight) continue;
    const [a, b] = w.segEnds(state, sid).map(X), t = fmt(v.value_in), L = gap(a, b), n = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];  // into the room, on screen
    const half = wide(t, 15) / 2, off = Math.abs(n[0]) * (half + 9) + Math.abs(n[1]) * 16;
    if (L < Math.abs(n[1]) * half * 2 + 20) continue;
    for (const f of [0.5, 0.3, 0.7, 0.2, 0.8]) { const p = mix(a, b, f), q = [p[0] + n[0] * off, p[1] + n[1] * off], g = !under(q, half) && label(q, t, 'good', 15); if (g) { vals += g; break; } }
  }
  s += walls;
  for (const op of Object.values(state.openings)) if (!op.missing) for (const d of op.sides) if (rooms.includes(d.room)) {
    const a = X(w.at(state, d.a)), b = X(w.at(state, d.b)), n = w.outward(state, d.seg), z = X([0, 0]), y = X(n), k = gap(z, y), u = [(y[0] - z[0]) / k, (y[1] - z[1]) / k];
    s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="${V(op.type === 'door' ? 'bg' : 'panel')}" stroke-width="${small ? 5 : 10}"/>`;
    if (op.type !== 'door') s += [-2.5, 2.5].map(q => (small ? '' : line([a[0] + u[0] * q, a[1] + u[1] * q], [b[0] + u[0] * q, b[1] + u[1] * q], 'door', 2))).join('');
    if (small) continue;
    for (const p of [a, b]) s += line([p[0] - u[0] * 6, p[1] - u[1] * 6], [p[0] + u[0] * 6, p[1] + u[1] * 6], 'ink', 3);
    const t = o.doorText?.[Object.keys(state.openings).find(i => state.openings[i] === op)];
    if (t) { const half = wide(t, 15) / 2, off = Math.abs(u[0]) * (half + 10) + Math.abs(u[1]) * 19, m = mix(a, b, 0.5), p = [m[0] + u[0] * off, m[1] + u[1] * off]; p[0] = Math.min(W - half - 2, Math.max(half + 2, p[0]));
      if (o.walk) {  // one line lower if "start" or "finish" is in the way
        const e = w.segEnds(state, d.seg).map(X); if (e.some(q => Math.abs(q[0] - p[0]) < half + 40)) p[1] += 25;
      }
      top += label(p, t, 'mute', 15, true); }
  }
  // corner-to-corner shots already done, as thin lines
  if (!small) for (const [m, x] of Object.entries(state.shots)) if (!x.retired && x.line && ['diagonal', 'corner'].includes(x.kind) && o.results?.[m]?.value_in != null && x.rooms.every(r => rooms.includes(r)))
    s += line(...x.line.map(X), 'good', 3);
  if (o.ghost) s += `<path d="${wallPath(state, o.ghost, X)}" fill="none" stroke="${V('main')}" stroke-width="3.5" stroke-dasharray="1 8" stroke-linecap="round"/>`;
  s += vals + top;
  const across = r => { const x = corners(state, [r]).map(p => X(p)[0]); return Math.max(...x) - Math.min(...x); };
  if (o.names) for (const r of rooms) if (wide(state.rooms[r].name, 17) < across(r) - (o.walk ? 80 : 6)) s += label(spot(state, r).map((_, i) => X(spot(state, r))[i]), state.rooms[r].name, 'mute', 17);
  if (o.walk) s += walkIn(state, rooms[0], X, o.enter);
  if (o.exit) {
    const side = state.openings[o.exit].sides.find(x => x.room === rooms[0]), m = X(mix(w.at(state, side.a), w.at(state, side.b), 0.5));
    const back = Math.min(120, (H - 70) * 0.5);
    s += dash([[m[0], m[1] + back], [m[0], m[1] + 34]]) + you([m[0], m[1] + back + 6]);
  }
  if (o.now?.a) s += shotLine(X(o.now.a), X(o.now.b), small);
  return svg(W, H, s, o.name || 'Plan of ' + rooms.map(r => state.rooms[r].name).join(' and '));
}
const you = (p, cone = true) => (cone ? `<path d="M${p[0]} ${p[1]}l-30 -49A58 58 0 0 1 ${p[0] + 30} ${p[1] - 49}Z" fill="${V('main')}" opacity=".2"/>` : '') + `<circle cx="${p[0]}" cy="${p[1]}" r="10" fill="${V('main')}" stroke="${V('panel')}" stroke-width="4"/>`;
function shotLine(A, B, small) {
  const L = gap(A, B) || 1, u = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
  if (small) return line(A, B, 'main', 4) + pin(A, '', 4.5) + pin(B, '', 4.5);
  let s = line(A, B, 'main', 9);
  if (L > 90) { const c = mix(A, B, 0.5); s += `<path transform="translate(${c[0]} ${c[1]}) rotate(${Math.atan2(u[1], u[0]) * 180 / Math.PI})" d="M-3 -5l6 5-6 5" fill="none" stroke="${V('on-main')}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`; }
  const push = Math.max(0, (36 - L) / 2);  // too short for two letters side by side: slide them apart
  return s + pin([A[0] - u[0] * push, A[1] - u[1] * push], 'A') + pin([B[0] + u[0] * push, B[1] + u[1] * push], 'B');
}
// The walk around the room, a step in from the walls, from the start corner to the last one.
function walkIn(state, room, X, enter) {
  const walls = w.legs(state, room), pts = walls.map(s => X(w.segEnds(state, s)[1])), n = pts.length;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), d = Math.min(26, (Math.max(...xs) - Math.min(...xs)) * 0.16, (Math.max(...ys) - Math.min(...ys)) * 0.16);
  const dir = i => { const a = pts[(i + n) % n], b = pts[(i + 1 + n) % n], L = gap(a, b) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  let path = pts.map((p, i) => {
    const e = dir(i - 1), f = dir(i), a = [-e[1], e[0]], b = [-f[1], f[0]], c = 1 + a[0] * b[0] + a[1] * b[1], k = d / Math.max(c, 0.3);  // right-hand side is the room
    return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k];
  });
  for (let i = 0; i < path.length - 1; i++) {  // a wall shorter than the step turns inside out: cut the corner instead
    const a = path[i], b = path[i + 1], j = pts.length === path.length ? i : -1;
    if (j >= 0 && (b[0] - a[0]) * dir(j)[0] + (b[1] - a[1]) * dir(j)[1] < 0) path[i] = path[i + 1] = mix(a, b, 0.5);
  }
  path = path.filter((p, i) => !i || gap(p, path[i - 1]) > 1);
  const start = pts[0], end = pts[n - 1], away = (p, q) => { const c = [xs.reduce((a, b) => a + b) / n, ys.reduce((a, b) => a + b) / n]; return [p[0] + Math.sign(p[0] - c[0]) * q[0], p[1] + Math.sign(p[1] - c[1]) * q[1]]; };
  let s = dash(path) + text(away(start, [0, 27]), 'start', 'main', 17, 'bg') + text(away(end, [0, 22]), 'finish', 'mute', 17, 'bg');
  if (enter) { const side = state.openings[enter].sides.find(x => x.room === room), m = X(mix(w.at(state, side.a), w.at(state, side.b), 0.5)), deep = m[1] - Math.min(...ys); s += you([m[0], m[1] - Math.min(36, deep / 2)], deep > 110); }
  return s + pin(start, 'A');
}

// ---- close-ups: the wall cut open, with the room you're in at the bottom ----
export function closeUp(state, room, id, W, H, clear = 0) {
  const s = getShot(state, id), p = w.pose(state, room, id), seg = state.segments[p.sid], start = w.at(state, seg.to), end = w.at(state, seg.from), L = gap(start, end);
  const u = [(end[0] - start[0]) / L, (end[1] - start[1]) / L], v = q => (q[0] - start[0]) * u[0] + (q[1] - start[1]) * u[1], face = w.outward(state, p.sid);
  const holes = Object.values(state.openings).filter(o => !o.missing).flatMap(o => o.sides.filter(x => x.seg === p.sid).map(x => {
    const e = [v(w.at(state, x.a)), v(w.at(state, x.b))].sort((a, b) => a - b), other = o.sides.find(y => y !== x);
    const t = other && Math.abs((w.at(state, other.a)[0] - start[0]) * face[0] + (w.at(state, other.a)[1] - start[1]) * face[1]);
    return { a: e[0], b: e[1], type: o.type, me: o === state.openings[s.opening], to: other ? state.rooms[other.room].name : 'outside', t: t > 1 && t < 30 ? t : null };
  }));
  const me = holes.find(h => h.me), deep = me.t || 6, across = s.kind === 'thickness' || s.kind === 'ext_thickness';
  let A = v(p.a), B = v(p.b), l, r;
  if (across) { const low = Math.abs(A - me.a) < Math.abs(A - me.b), j = low ? me.a : me.b, room_ = Math.min(26, (me.b - me.a) * 0.8); [l, r] = low ? [j - 9, j + room_] : [j - room_, j + 9]; A = B = j; }
  else { const pad = Math.max(16, (me.b - me.a) * 0.35), lo = Math.min(A, B, me.a), hi = Math.max(A, B, me.b); l = lo - pad; r = hi + pad; }
  l = Math.max(l, -7); r = Math.min(r, L + 7);
  const k = W / (r - l), x = q => (q - l) * k, t = Math.max(16, Math.min(H * 0.3, deep * k)), y1 = Math.round(H * (across ? 0.62 : 0.55)), y0 = y1 - t;
  const ink = (a, b) => line(a, b, 'ink', 3), turn = w.turns(state, room), i = state.rooms[room].segs.indexOf(p.sid), n = turn.length;
  let out = `<path d="M${Math.max(0, x(0))} ${y1}H${Math.min(W, x(L))}V${H}H${Math.max(0, x(0))}Z" fill="${V('panel')}"/>`;
  const solid = (a, b) => { a = Math.max(a, l - 1); b = Math.min(b, r + 1); return b <= a ? '' : `<path d="M${x(a)} ${y0}H${x(b)}V${y1}H${x(a)}Z" fill="${V('line')}"/>` + ink([x(a), y0], [x(b), y0]) + ink([x(a), y1], [x(b), y1]); };
  let from = -7;
  for (const h of [...holes].sort((a, b) => a.a - b.a)) {
    out += solid(from, h.a); from = h.b;
    if (h.b > l && h.a < r) {
      if (h.type === 'window') out += [0, 0.5, 1].map(f => line([x(h.a), y0 + t * f], [x(h.b), y0 + t * f], 'door', 2.5)).join('');
      out += [h.a, h.b].filter(q => q > l && q < r).map(q => ink([x(q), y0], [x(q), y1])).join('');
    }
  }
  out += solid(from, L + 7);
  for (const [q, side, bend] of [[0, -1, turn[(i + 1) % n]], [L, 1, turn[i]]]) if (q > l - 1 && q < r + 1) {  // the corners, if they're in view
    if (bend > 0) out += `<path d="M${x(q)} ${y1 - 2}V${H}H${side < 0 ? 0 : W}V${y1 - 2}Z" fill="${V('line')}"/>` + ink([x(q), y1], [x(q), H]);
    else out += `<path d="M${x(q)} ${y0 - 2}V${H}H${side < 0 ? 0 : W}V${y0 - 2}Z" fill="${V('panel')}"/>` + ink([x(q), y1], [x(q), y0]);
  }
  const gapMid = (Math.max(l, me.a) + Math.min(r, me.b)) / 2, word = me.type;
  if (word === 'door') out += text([x(gapMid) + (across ? (A === me.a ? 18 : -18) : 0), t > 26 ? (y0 + y1) / 2 : y0 - 14], 'door', 'mute', 15);
  out += text([(W - clear) / 2, 14], me.to, 'mute', 15) + text([W / 2, H - 14], `${state.rooms[room].name}, you are here`, 'mute', 15);
  if (across) { const q = x(A) + (A === me.a ? 17 : -17); return svg(W, H, out + shotLine([q, y1], [q, y0]), w.title(state, room, id)); }
  const y = y1 + 26;
  for (const q of [A, B]) out += `<path d="M${x(q)} ${y1}V${y}" stroke="${V('main')}" stroke-width="2.5" stroke-dasharray="3 4"/>`;
  return svg(W, H, out + shotLine([x(A), y], [x(B), y]), w.title(state, room, id));
}

// ---- the whole floor ----
// The point in a room that is furthest from any wall, for its name.
const spots = new Map();
export function spot(state, room) {
  const ends = state.rooms[room].segs.map(s => w.segEnds(state, s)), key = JSON.stringify(ends);
  if (spots.has(key)) return spots.get(key);
  const xs = ends.map(e => e[0][0]), ys = ends.map(e => e[0][1]), x0 = Math.min(...xs), y0 = Math.min(...ys), dx = Math.max(...xs) - x0, dy = Math.max(...ys) - y0;
  let best = [x0 + dx / 2, y0 + dy / 2], far = -1;
  for (let i = 1; i < 24; i++) for (let j = 1; j < 24; j++) {
    const p = [x0 + dx * i / 24, y0 + dy * j / 24];
    let inside = false, d = 1e9;
    for (const [a, b] of ends) {
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) inside = !inside;
      const e = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / (e[0] ** 2 + e[1] ** 2 || 1)));
      d = Math.min(d, gap(p, mix(a, b, t)));
    }
    d -= gap(p, [x0 + dx / 2, y0 + dy / 2]) * 0.02;  // ties go to the middle
    if (inside && d > far) { far = d; best = p; }
  }
  spots.set(key, best);
  return best;
}
// rooms: {id: {state: done | next | fix | todo | lock, note, short, n}}; lock = someone else is in there. way: door IDs from `from` to the next room
export function floorMap(state, rooms, W, H, from, way) {
  const ids = Object.keys(rooms), X = fit(corners(state, ids), [0, 1], W, H, [5, 6, 5, 6]), col = { done: 'good', next: 'main', fix: 'warn', todo: 'door', lock: 'mute' };
  let s = '', names = '';
  for (const r of ids.sort((a, b) => (rooms[a].state === 'next') - (rooms[b].state === 'next'))) {
    const q = rooms[r];
    s += `<path class="tap" data-act="room" data-id="${esc(r)}" role="button" aria-label="${esc(`${state.rooms[r].name}, ${q.note}`)}" d="${outline(state, r, X)}" fill="${V({ done: 'good-soft', lock: 'line' }[q.state] || 'panel')}" stroke="${V(col[q.state])}" stroke-width="${q.state === 'next' ? 6 : 3}" stroke-linejoin="round"/>`;
  }
  const mid = d => [0, 1].map(i => d.sides.flatMap(x => [w.at(state, x.a)[i], w.at(state, x.b)[i]]).reduce((a, b) => a + b, 0) / d.sides.length / 2);
  for (const o of Object.values(state.openings)) if (o.type === 'door' && !o.missing) for (const d of o.sides) if (ids.includes(d.room)) s += `<path class="thru" d="M${X(w.at(state, d.a)).join(' ')}L${X(w.at(state, d.b)).join(' ')}" stroke="${V('bg')}" stroke-width="9"/>`;
  for (const r of ids) {
    const q = rooms[r], p = X(spot(state, r)), c = q.state === 'todo' ? 'mute' : col[q.state], e = state.rooms[r].segs.map(x => X(w.segEnds(state, x)[0]));
    const w0 = Math.max(...e.map(a => a[0])) - Math.min(...e.map(a => a[0])), h0 = Math.max(...e.map(a => a[1])) - Math.min(...e.map(a => a[1])), name = state.rooms[r].name;
    const z = [17, 15].find(k => wide(name, k) < w0 - 10), note = z && h0 > 74 && [q.note, q.short].find(t => t && wide(t, 15) < w0 - 6), at = [p[0], p[1] - (note ? 27 : z && h0 > 44 ? 13 : 0)], dot = q.state === 'lock' ? `<circle cx="${at[0]}" cy="${at[1]}" r="13" fill="${V('ink')}"/><path d="M${at[0] - 5.5} ${at[1] - 1}h11v7.5h-11zM${at[0] - 3.2} ${at[1] - 1}v-2.6a3.2 3.2 0 0 1 6.4 0v2.6" fill="none" stroke="${V('bg')}" stroke-width="2" stroke-linejoin="round"/>` : `<circle cx="${p[0]}" cy="${p[1] - (note ? 27 : z && h0 > 44 ? 13 : 0)}" r="12" fill="${V(c)}"/>${text([p[0], p[1] - (note ? 27 : z && h0 > 44 ? 13 : 0)], q.state === 'done' ? '\u2713' : q.n, 'bg', 15)}`;
    names += dot + (z && h0 > 44 ? text([p[0], p[1] + (note ? -4 : 12)], name, 'ink', z) : '') + (note ? text([p[0], p[1] + 16], note, q.state === 'lock' ? 'ink' : c, 15) : '');
  }
  let leg = '';
  if (from && way?.length) {
    const first = state.openings[way[0]], pts = way.map(d => X(mid(state.openings[d]))), step = (d, room, k) => { const side = state.openings[d].sides.find(x => x.room === room), o = w.outward(state, side.seg), m = X(mid(state.openings[d])); return [m[0] - o[0] * k, m[1] + o[1] * k]; };
    let r = from; for (const d of way) r = state.openings[d].sides.find(x => x.room !== r)?.room ?? r;
    const a = step(way[0], from, 34), all = [a, ...pts, step(way[way.length - 1], r, 20)];
    leg = `<path d="M${all.map(p => p.join(' ')).join('L')}" fill="none" stroke="${V('main')}" stroke-width="4.5" stroke-dasharray="1 9" stroke-linecap="round" stroke-linejoin="round"/>` + arrow(all) + `<circle cx="${a[0]}" cy="${a[1]}" r="9" fill="${V('main')}" stroke="${V('panel')}" stroke-width="4"/>`;
  }
  return svg(W, H, s + `<g class="thru">${leg}${names}</g>`, 'Floor map');
}

// ---- the small pictures next to each instruction ----
const ICON = {
  wall: 'M5 6v32M51 6v32M12 22h32M18 15l-7 7 7 7M38 15l7 7-7 7', diag: 'M8 5h40v34H8zM14 34L42 10M15 25v9h9M33 10h9v9', door: 'M3 12h13v14H3zM40 12h13v14H40zM18 36h20M23 31l-5 5 5 5M33 31l5 5-5 5',
  thick: 'M6 14h12v18H6zM38 14h12v18H38zM28 10v26M23 15l5-5 5 5M23 31l5 5 5-5', toDoor: 'M5 6v32M12 22h20M17 16l-6 6 6 6M27 16l6 6-6 6M39 14h12v16H39', fromDoor: 'M51 6v32M44 22H24M39 16l6 6-6 6M29 16l-6 6 6 6M17 14H5v16h12',
  curve: 'M5 12q23 -16 46 0M5 34h46M28 9v20M23 24l5 5 5-5', walk: 'M28 38V8M16 20L28 7l12 13', ok: 'M12 23l11 11L45 11', lock: 'M14 20h28v18H14zM20 20v-5a8 8 0 0 1 16 0v5', laptop: 'M14 11h28v19H14zM8 36h40', people: 'M12 38v-3a10 10 0 0 1 20 0v3M22 19a6 6 0 1 0 0-12 6 6 0 0 0 0 12M36 25a9 9 0 0 1 9 9v4M34 8a6 6 0 0 1 0 11', warn: 'M28 8v18M28 35v1',
};
export const icon = n => `<svg width="56" height="44" viewBox="0 0 56 44" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
export const iconFor = (state, room, id) => {
  const s = getShot(state, id);
  if (s.kind === 'offset') return s.from === state.segments[s.seg].to ? 'toDoor' : 'fromDoor';
  return { diagonal: 'diag', corner: 'diag', through: 'diag', opening: 'door', thickness: 'thick', ext_thickness: 'thick', depth: 'curve' }[s.kind] || 'wall';
};
