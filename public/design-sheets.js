/* Deck Plus design tool: what the drawing takes to build.
 *
 *   frameOf(e)    the framing of one deck (or a porch's deck floor): joists, rim, ledger,
 *                 beams with their splices, posts and their size, footings, bracing
 *   takeoff()     the materials list, and the cut list behind it
 *   elevation(v)  the drawing seen from the front, rear, left or right, with heights
 *
 * design-editor.html loads this and hands over its own geometry (qxSheets(api)), so the
 * numbers here come from the same joists, beams and posts the framing plan draws.
 *
 * The sizing rules are the builder's working defaults, not an engineer's stamp:
 *   joists 12" o.c.: 2x8 to a 13' span, 2x10 to 16', 2x12 beyond
 *   drop beams on posts no more than 8' apart: (2) 2x10 to a 10' joist span, (2) 2x12 to 14',
 *   (3) 2x12 beyond; lumber comes 8' to 20', so a longer beam is spliced over a post, the
 *   splices staggered ply to ply; a joist longer than 20' is two pieces sistered 4' past each other
 *   posts 4x4 to 8' tall and 6x6 above (or always 6x6)
 *   bracing by height: none on a deck on the house under 4'; knee braces on every post from
 *   there (from 30" when freestanding); 2x6 cross bracing between posts as well from 10'
 */
(function () {
  'use strict';
  window.qxSheets = function (api) {
    const { S, polyOf, edges, elH, beamPlan, stairInfo, renderModel, fmt } = api;
    const OC = api.JOIST_OC || 1, RUN = api.RUN || 11 / 12, RAIL_H = api.RAIL_H || 3, RAIL_SECTION = api.RAIL_SECTION || 8;
    const STOCK = [8, 10, 12, 14, 16, 20], BOARDS = [12, 16, 20], MAX_STOCK = 20;
    const DEPTH = { '2x6': 5.5 / 12, '2x8': 7.25 / 12, '2x10': 9.25 / 12, '2x12': 11.25 / 12 };
    const DECK_T = 1 / 12, BOARD_W = 5.5 / 12, GAP = 0.125 / 12, FOOT_D = 1;      // footing: 12" below grade
    const stockOf = (len, list = STOCK) => list.find(s => s >= len - 1e-6) || list[list.length - 1];
    const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    const isHouse = ([a, b]) => Math.abs(a[1]) < 0.05 && Math.abs(b[1]) < 0.05;
    const area = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    // where the line x = v (or z = v) crosses the outline: [[from, to], ...]
    const clip = (pts, axis, v) => {
      const hits = [];
      edges(pts).forEach(([a, b]) => {
        const [a0, a1, b0, b1] = axis === 'x' ? [a[0], a[1], b[0], b[1]] : [a[1], a[0], b[1], b[0]];
        if ((a0 <= v && b0 > v) || (b0 <= v && a0 > v)) hits.push(a1 + (v - a0) / (b0 - a0) * (b1 - a1));
      });
      hits.sort((p, q) => p - q);
      const out = []; for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i], hits[i + 1]]); return out;
    };
    const framed = (e) => e.type === 'deck' || (e.type === 'porch' && e.floor === 'deck');

    // ═══ Framing of one floor ════════════════════════════════════════════════
    function frameOf(e) {
      const porch = e.type === 'porch', pts = polyOf(e), h = elH(e);
      const bp = beamPlan(e, pts, porch), runs = bp.runs.filter(r => !r.hang), attached = bp.back != null;
      const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
      // the longest joist span: from what carries the joist behind (the ledger or a beam) out to the beam
      let span = 0;
      runs.forEach(r => { if (r.flat) span = Math.max(span, Math.abs(r.A[1] - (r.sup ?? bp.back ?? z0))); });
      if (!span) span = z1 - z0;
      const joistSize = span <= 13 ? '2x8' : span <= 16 ? '2x10' : '2x12';
      const beamSize = span <= 10 ? '2x10' : '2x12', beamPly = span <= 14 ? 2 : 3;
      const jd = DEPTH[joistSize], bd = DEPTH[beamSize];

      // joists, cut where they lap over an inner beam (1'6" past it each way)
      const mids = runs.filter(r => r.mid), joists = [];
      for (let x = x0 + OC; x < x1 - 0.2; x += OC) clip(pts, 'x', x).forEach(([a, b]) => {
        const cuts = mids.filter(m => Math.min(m.A[0], m.B[0]) - 0.01 <= x && x <= Math.max(m.A[0], m.B[0]) + 0.01 && m.A[1] > a + 1 && m.A[1] < b - 1).map(m => m.A[1]).sort((p, q) => p - q);
        let from = a; const lapped = cuts.length > 0;
        cuts.forEach(c => { joists.push({ x, a: from, b: c + 0.75, lapped }); from = c - 0.75; });
        joists.push({ x, a: from, b, lapped });
      });
      // longer than the longest board: two pieces, sistered 4' past each other
      const pieces = [];
      joists.forEach(j => { const L = j.b - j.a;
        if (L > MAX_STOCK + 1e-6) { const m = (j.a + j.b) / 2; pieces.push({ ...j, b: m + 2, sistered: true }, { ...j, a: m - 2, sistered: true }); }
        else pieces.push(j); });
      pieces.forEach(j => { j.len = j.b - j.a; });

      const rimPly = porch ? 3 : (e.border === '1' || e.border === '2') ? 2 : 1;
      const rims = edges(pts).filter(ed => !isHouse(ed)).map(([a, b]) => dist(a, b));
      const ledgers = edges(pts).filter(isHouse).map(([a, b]) => dist(a, b));

      // beams: each ply in pieces no longer than 20', breaking over a post; the second ply's
      // first break comes early so no two plies break over the same post
      const beams = runs.map(r => {
        const posts = r.postT || [], len = r.len, plies = [];
        for (let k = 0; k < beamPly; k++) {
          const list = []; let from = 0, first = true;
          while (len - from > MAX_STOCK + 1e-6) {
            const reach = first && k % 2 === 1 ? 12 : MAX_STOCK;
            const over = posts.filter(t => t > from + 2 && t <= from + reach + 1e-6);
            const at = over.length ? over[over.length - 1] : from + reach;
            list.push([from, at]); from = at; first = false;
          }
          list.push([from, len]); plies.push(list);
        }
        const splices = [...new Set(plies.flatMap(p => p.slice(0, -1).map(q => +q[1].toFixed(2))))].sort((a, b) => a - b);
        return { r, len, plies, splices, flush: !!r.flush, mid: !!r.mid, flat: !!r.flat };
      });

      const postRule = e.posts || S.build.posts || 'auto', posts = [];
      beams.forEach((b, bi) => (b.r.posts || []).forEach((q, i) => {
        const ht = Math.max(0.25, h - DECK_T - (b.flush ? Math.max(jd, bd) : jd + bd));     // grade to the underside of the beam
        posts.push({ x: q[0], z: q[1], t: b.r.postT[i], beam: bi, ht, size: postRule === '6x6' || ht > 8 ? '6x6' : '4x4', first: i === 0, last: i === b.r.posts.length - 1 });
      }));

      // a room walled in below: the walls brace the posts, so no knee braces unless asked for
      const mode = e.bracing || (['sunroom', 'ezebreeze', 'screen'].includes(e.below) ? 'none' : 'auto');
      const knee = mode === 'knee' || mode === 'cross' || (mode === 'auto' && (attached ? h >= 4 : h >= 2.5));
      const cross = mode === 'cross' || (mode === 'auto' && h >= 10);
      // a knee brace leaves the post a third of the way down and meets the beam at 45°
      const leg = (p) => Math.min(3, Math.max(1.5, p.ht / 3));
      const braces = knee ? posts.flatMap((p, i) => [p.first ? null : -1, p.last ? null : 1].filter(d => d != null && p.ht - leg(p) > 0.4).map(dir => ({ post: i, dir, leg: leg(p) }))) : [];
      const crosses = [];
      if (cross) beams.forEach((b, bi) => { const mine = posts.map((p, i) => ({ p, i })).filter(o => o.p.beam === bi);
        for (let k = 0; k + 1 < mine.length; k++) crosses.push({ a: mine[k].i, b: mine[k + 1].i }); });

      return { e, porch, pts, h, attached, span, joistSize, beamSize, beamPly, jd, bd, joists: pieces, rimPly, rims, ledgers, beams, posts,
        knee: braces.length > 0, cross: crosses.length > 0, kneePerp: braces.length > 0 && !attached, braces, crosses, box: { x0, x1, z0, z1 }, area: area(pts) };
    }

    // ═══ Materials ═══════════════════════════════════════════════════════════
    // → { rows: [{ group, desc, size, qty, unit }], cuts: [{ what, size, stock, cut, qty }] }
    function takeoff() {
      const names = api.names ? api.names() : {};
      const rows = [], cuts = new Map(), lumber = new Map();
      const add = (group, desc, size, qty, unit = 'each') => { if (qty > 0) rows.push({ group, desc, size, qty: Math.ceil(qty - 1e-6), unit }); };
      const cut = (what, size, stock, len, qty = 1) => { const c = Math.round(len * 12) / 12, k = `${what}|${size}|${stock}|${c.toFixed(3)}`; const o = cuts.get(k) || { what, size, stock, cut: c, qty: 0 }; o.qty += qty; cuts.set(k, o); };
      // a piece of lumber: counted under its stock length, and on the cut list at its own
      const stick = (group, what, size, len, qty = 1, list = STOCK) => {
        if (!(len > 0.05) || !(qty > 0)) return;
        const st = stockOf(len, list), k = `${group}|${size}|${st}`;
        lumber.set(k, { group, size, stock: st, qty: (lumber.get(k)?.qty || 0) + qty });
        cut(what, size, st, len, qty);
      };
      // short pieces cut from one board: as many boards as their total length needs
      const shorts = (group, what, size, len, qty) => { if (!(qty > 0)) return; const per = Math.max(1, Math.floor(16 / len)); const k = `${group}|${size}|16`;
        lumber.set(k, { group, size, stock: 16, qty: (lumber.get(k)?.qty || 0) + Math.ceil(qty / per) }); cut(what, size, 16, len, qty); };

      let footings = 0, bags = 0, hangers = new Map(), bases = new Map(), ledgerLF = 0, deckSF = 0, braceN = 0;
      const shortPosts = new Map();      // posts of 4' or less: several come out of one 8' stick
      const decking = new Map();
      S.els.filter(framed).forEach(e => {
        const f = frameOf(e);
        f.joists.forEach(j => stick('Lumber', j.sistered ? 'Joist, sistered' : j.lapped ? 'Joist, lapped over beam' : 'Joist', f.joistSize, j.len));
        f.rims.forEach(L => { for (let k = 0; k < f.rimPly; k++) { let left = L; while (left > MAX_STOCK + 1e-6) { stick('Lumber', 'Rim joist', f.joistSize, MAX_STOCK); left -= MAX_STOCK; } stick('Lumber', 'Rim joist', f.joistSize, left); } });
        f.ledgers.forEach(L => { ledgerLF += L; let left = L; while (left > MAX_STOCK + 1e-6) { stick('Lumber', 'Ledger', f.joistSize, MAX_STOCK); left -= MAX_STOCK; } stick('Lumber', 'Ledger', f.joistSize, left); });
        f.beams.forEach(b => b.plies.forEach(p => p.forEach(([a, c]) => stick('Lumber', b.flush ? 'Flush beam' : 'Beam', f.beamSize, c - a))));
        f.posts.forEach(p => { footings++; bags += p.size === '6x6' ? 3 : 2; bases.set(p.size, (bases.get(p.size) || 0) + 1);
          if (p.ht <= 4) shortPosts.set(p.size, [...(shortPosts.get(p.size) || []), p.ht]); else stick('Lumber', 'Post', p.size, p.ht, 1, [8, 10, 12, 16, 20]); });
        // mid-span blocking between every pair of joists where the span is over 10'
        if (f.span > 10) shorts('Lumber', 'Blocking', f.joistSize, OC - 0.125, Math.max(0, Math.round((f.box.x1 - f.box.x0) / OC) - 1));
        f.braces.forEach(b => { shorts('Lumber', 'Knee brace', '4x4', b.leg * Math.SQRT2 + 0.25, f.kneePerp ? 2 : 1); braceN += f.kneePerp ? 2 : 1; });
        f.crosses.forEach(c => { const a = f.posts[c.a], b = f.posts[c.b], L = Math.hypot(Math.hypot(b.x - a.x, b.z - a.z), Math.max(1, a.ht - 1)); stick('Lumber', 'Cross brace', '2x6', L, 2); braceN += 2; });
        // a hanger for each joist end on the ledger, and on a flush beam
        const onLedger = f.attached ? f.joists.filter(j => Math.abs(j.a - f.box.z0) < 0.1).length : 0, onFlush = f.beams.some(b => b.flush) ? f.joists.filter(j => !j.lapped || j.b > f.box.z1 - 1).length : 0;
        hangers.set(f.joistSize, (hangers.get(f.joistSize) || 0) + onLedger + onFlush);
        // decking: boards run across the joists, row by row, cut at each transition board
        deckSF += f.area;
        const trans = e.type === 'deck' && api.transitionsOf ? api.transitionsOf(e) : [];
        for (let z = f.box.z0 + BOARD_W / 2; z < f.box.z1; z += BOARD_W + GAP) clip(f.pts, 'z', z).forEach(([c, d]) => {
          const at = [c, ...trans.filter(x => x > c + 0.3 && x < d - 0.3), d];
          for (let i = 0; i + 1 < at.length; i++) { let L = at[i + 1] - at[i];
            while (L > 20 + 1e-6) { decking.set(20, (decking.get(20) || 0) + 1); cut('Decking', 'board', 20, 20); L -= 20; }
            if (L > 0.3) { const st = stockOf(L, BOARDS); decking.set(st, (decking.get(st) || 0) + 1); cut('Decking', 'board', st, Math.round(L * 2) / 2); } }
        });
        trans.forEach(x => clip(f.pts, 'x', x).forEach(([a, b]) => { const L = b - a, st = stockOf(Math.min(L, 20), BOARDS); decking.set(st, (decking.get(st) || 0) + Math.ceil(L / 20)); cut('Transition board', 'board', st, Math.min(L, 20), Math.ceil(L / 20)); }));
        if (e.border === '1' || e.border === '2') f.rims.forEach(L => { const n = Number(e.border); for (let k = 0; k < n; k++) { const st = stockOf(Math.min(L, 20), BOARDS); decking.set(st, (decking.get(st) || 0) + Math.ceil(L / 20)); cut('Border board', 'board', st, Math.min(L, 20), Math.ceil(L / 20)); } });
      });
      // landings: a small framed floor on four posts
      S.els.filter(e => e.type === 'landing').forEach(e => {
        const w = Number(e.w) || 4, d = Number(e.d) || 4, h = Number(e.h) || 0;
        for (let x = OC; x < w - 0.2; x += OC) stick('Lumber', 'Landing joist', '2x8', d);
        [w, w, d, d].forEach(L => stick('Lumber', 'Landing rim', '2x8', L));
        for (let k = 0; k < 4; k++) { stick('Lumber', 'Post', '4x4', Math.max(0.5, h - 0.7), 1, [8, 10, 12, 16, 20]); footings++; bags += 2; bases.set('4x4', (bases.get('4x4') || 0) + 1); }
        deckSF += w * d;
        for (let z = BOARD_W / 2; z < d; z += BOARD_W + GAP) { const st = stockOf(w, BOARDS); decking.set(st, (decking.get(st) || 0) + 1); cut('Decking, landing', 'board', st, w); }
      });
      // stairs: stringers 12" o.c., two boards a tread, a riser board each
      let stairTreadLF = 0, riserLF = 0;
      S.els.filter(e => e.type === 'stairs' && e.of == null && e.on == null).forEach(e => {
        const i = stairInfo(e), w = i.run ? i.run.len : (Number(e.w) || 4), n = i.n, rise = i.rise;
        const L = Math.hypot(n * rise, Math.max(1, n - 1) * RUN) + 1;
        stick('Lumber', 'Stair stringer', '2x12', Math.min(L, 20), Math.max(2, Math.ceil(w / OC) + 1));
        const treads = Math.max(0, n - 1);
        for (let k = 0; k < treads * 2; k++) { let left = w; while (left > 0.3) { const p = Math.min(left, 20), st = stockOf(p, BOARDS); decking.set(st, (decking.get(st) || 0) + 1); cut('Stair tread', 'board', st, p); left -= p; } }
        stairTreadLF += treads * 2 * w; riserLF += n * w;
      });

      shortPosts.forEach((list, size) => { let sticks = 0, left = 0; list.sort((a, b) => b - a).forEach(L => { if (left < L) { sticks++; left = 8; } left -= L; cut('Post', size, 8, L); });
        const k = `Lumber|${size}|8`; lumber.set(k, { group: 'Lumber', size, stock: 8, qty: (lumber.get(k)?.qty || 0) + sticks }); });
      add('Footings', 'Concrete, 80 lb bag', '', bags, 'bag');
      add('Footings', 'Footings to dig', '', footings, 'each');
      [...lumber.values()].sort((a, b) => a.size.localeCompare(b.size, undefined, { numeric: true }) || a.stock - b.stock)
        .forEach(l => add('Lumber', `${l.size} treated`, `${l.stock}′`, l.qty));
      [...decking.entries()].sort((a, b) => a[0] - b[0]).forEach(([st, n]) => add('Decking', names.decking || 'Deck boards', `${st}′`, n));
      if (riserLF > 0) add('Decking', 'Riser / fascia board', '12′', riserLF / 12);
      // fascia over the rim on every open side
      const model = renderModel(), flat = S.els.filter(e => e.type === 'deck' || e.type === 'landing');
      let railLF = 0, openLF = 0; const railPostAt = new Set();
      (model.free.plats || []).forEach((q, k) => {
        (q.edges || []).forEach(ed => {
          (ed.rails || []).forEach(r => { const L = Math.hypot(r[2] - r[0], r[3] - r[1]); if (L < 0.5) return; railLF += L; const n = Math.ceil(L / RAIL_SECTION);
            for (let i = 0; i <= n; i++) railPostAt.add(`${k}|${Math.round(r[0] + (r[2] - r[0]) * i / n)}|${Math.round(r[1] + (r[3] - r[1]) * i / n)}`); });
          (ed.skirt || []).forEach(([a, b]) => { openLF += b - a; });
        });
        void flat[k];
      });
      add('Decking', 'Fascia board', '12′', openLF / 12);
      add('Railing', names.rail || 'Railing', '', railLF, 'LF');
      add('Railing', 'Rail posts', '', railPostAt.size);
      // stair rails: both sides of a stair of four risers or more
      let stairRail = 0;
      S.els.filter(e => e.type === 'stairs' && e.of == null && e.on == null).forEach(e => { const i = stairInfo(e); if (!i.run && i.n >= 4) stairRail += 2 * Math.hypot(i.n * i.rise, (i.n - 1) * RUN); });
      add('Railing', 'Stair railing', '', stairRail, 'LF');
      [...hangers.entries()].forEach(([size, n]) => add('Hardware', 'Joist hanger', size, n));
      [...bases.entries()].forEach(([size, n]) => { add('Hardware', 'Post base', size, n); add('Hardware', 'Post cap / beam connector', size, n); });
      add('Hardware', 'Ledger structural screws (2 every 16″)', '5″', Math.ceil(ledgerLF * 12 / 16) * 2);
      add('Hardware', 'Ledger flashing', '', ledgerLF, 'LF');
      add('Hardware', 'Hidden fastener clips, box (50 sq ft)', '', deckSF * (16 / 12) / 50, 'box');
      add('Hardware', 'Structural screws for braces', '6″', braceN * 4);
      // hardscape
      S.els.filter(e => e.type === 'patio').forEach(e => {
        const pts = polyOf(e), sf = area(pts), per = edges(pts).reduce((s, [a, b]) => s + dist(a, b), 0), wall = Number(e.wallH) || 0, name = e.label || (e.path ? (e.mat === 'concrete' ? 'Concrete walkway' : 'Paver walkway') : (e.mat === 'concrete' ? 'Concrete patio' : 'Paver patio'));
        if (e.mat === 'concrete') add('Hardscape', `${name}: concrete, 4″ slab`, '', sf * (4 / 12) / 27 * 1.05, 'cu yd');
        else { add('Hardscape', `${name}: pavers (5% for cuts)`, '', sf * 1.05, 'sq ft'); add('Hardscape', `${name}: bedding sand, 1″`, '', sf * (1 / 12) / 27, 'cu yd'); add('Hardscape', `${name}: edge restraint`, '', per, 'LF'); }
        add('Hardscape', `${name}: stone base, 4″`, '', sf * (4 / 12) / 27, 'cu yd');
        if (wall > 0) { const wl = Number(e.wallLen) || per; add('Hardscape', `${name}: wall block, face`, '', wl * wall, 'sq ft'); add('Hardscape', `${name}: wall cap`, '', wl, 'LF');
          const treadLF = S.els.filter(o => o.type === 'stairs' && o.on === e.id).reduce((s, o) => { const i = stairInfo(o); return s + Math.max(0, i.n - 1) * (i.run ? i.run.len : (Number(o.w) || 4)); }, 0);
          if (treadLF > 0) add('Hardscape', `${name}: block step treads`, '', treadLF, 'LF'); }
      });
      return { rows, cuts: [...cuts.values()].sort((a, b) => a.what.localeCompare(b.what) || a.size.localeCompare(b.size, undefined, { numeric: true }) || a.stock - b.stock || b.cut - a.cut) };
    }

    // ═══ Elevations ══════════════════════════════════════════════════════════
    // Everything is a box, a polygon or a line in feet; a view turns (x, z) into "across" and
    // "how near", and the pieces are painted far to near so nearer ones cover what's behind.
    const VIEWS = { front: 'Front', rear: 'Rear', left: 'Left', right: 'Right' };
    const proj = (v) => v === 'front' ? (x, z) => [x, z] : v === 'rear' ? (x, z) => [-x, -z] : v === 'left' ? (x, z) => [z, -x] : (x, z) => [-z, x];
    function elevationParts(view) {
      const P = proj(view), parts = [], dims = [];
      const INK = '#1f2a44', BLUE = '#2f4f9e';
      const span = (ptsXZ) => { const u = ptsXZ.map(([x, z]) => P(x, z)); return { u0: Math.min(...u.map(q => q[0])), u1: Math.max(...u.map(q => q[0])), near: Math.max(...u.map(q => q[1])), mid: u.reduce((s, q) => s + q[1], 0) / u.length }; };
      const box = (ptsXZ, y0, y1, o = {}) => { const s = span(ptsXZ); let { u0, u1 } = s; if (u1 - u0 < (o.min || 0)) { const c = (u0 + u1) / 2; u0 = c - (o.min || 0) / 2; u1 = c + (o.min || 0) / 2; }
        parts.push({ t: 'rect', u0, u1, y0, y1, near: o.near ?? s.near, fill: o.fill ?? '#fff', stroke: o.stroke ?? INK, sw: o.sw ?? 1, dash: o.dash || null }); return { u0, u1 }; };
      const line = (a, b, ya, yb, o = {}) => { const A = P(a[0], a[1]), B = P(b[0], b[1]); parts.push({ t: 'line', u0: A[0], u1: B[0], y0: ya, y1: yb, near: o.near ?? Math.max(A[1], B[1]) + 0.01, stroke: o.stroke ?? INK, sw: o.sw ?? 1 }); };
      const poly = (pts3, o = {}) => { const q = pts3.map(([x, y, z]) => { const [u, n] = P(x, z); return [u, y, n]; });
        parts.push({ t: 'poly', pts: q.map(([u, y]) => [u, y]), near: o.near ?? q.reduce((s, c) => s + c[2], 0) / q.length, fill: o.fill ?? '#fff', stroke: o.stroke ?? INK, sw: o.sw ?? 1 }); };
      let lo = Infinity, hi = -Infinity, top = 0, deckDim = null, railDim = null, porchDim = null;
      const reach = (u0, u1, y) => { lo = Math.min(lo, u0); hi = Math.max(hi, u1); top = Math.max(top, y); };

      S.els.forEach(e => {
        if (framed(e)) {
          const f = frameOf(e), h = f.h, band = h - DECK_T - f.jd;
          const s = box(f.pts, band, h - DECK_T, { fill: '#fff' }); box(f.pts, h - DECK_T, h, { fill: '#e8ecf3' });
          reach(s.u0, s.u1, h); if (!deckDim || h > deckDim.h) deckDim = { h };
          f.beams.forEach(b => { const y1 = b.flush ? h - DECK_T : band, y0 = y1 - f.bd; box([b.r.A, b.r.B], y0, y1, { min: f.beamPly * 0.125, fill: '#fff', near: span([b.r.A, b.r.B]).near - 0.05 }); });
          f.posts.forEach(p => { const w = p.size === '6x6' ? 5.5 / 12 : 3.5 / 12;
            box([[p.x - w / 2, p.z - w / 2], [p.x + w / 2, p.z + w / 2], [p.x - w / 2, p.z + w / 2], [p.x + w / 2, p.z - w / 2]], -(FOOT_D - 0.67), p.ht, { fill: '#fff' });
            box([[p.x - 0.67, p.z - 0.67], [p.x + 0.67, p.z + 0.67], [p.x - 0.67, p.z + 0.67], [p.x + 0.67, p.z - 0.67]], -FOOT_D, -(FOOT_D - 0.67), { fill: INK }); });
          f.braces.forEach(b => { const p = f.posts[b.post], r = f.beams[p.beam].r, q = [p.x + r.ux * b.dir * b.leg, p.z + r.uz * b.dir * b.leg]; line([p.x, p.z], q, p.ht - b.leg, p.ht, { stroke: BLUE, sw: 1.6 });
            if (f.kneePerp) line([p.x, p.z], [p.x, p.z - b.leg], p.ht - b.leg, p.ht, { stroke: BLUE, sw: 1.6 }); });
          f.crosses.forEach(c => { const a = f.posts[c.a], b = f.posts[c.b]; line([a.x, a.z], [b.x, b.z], 0.5, b.ht - 0.5, { stroke: BLUE, sw: 1.4 }); line([a.x, a.z], [b.x, b.z], a.ht - 0.5, 0.5, { stroke: BLUE, sw: 1.4 }); });
        } else if (e.type === 'landing') {
          const pts = polyOf(e), h = elH(e); const s = box(pts, h - DECK_T - 7.25 / 12, h, { fill: '#fff' }); reach(s.u0, s.u1, h);
          pts.forEach(([x, z]) => box([[x - 0.15, z - 0.15], [x + 0.15, z + 0.15]], 0, h - 0.7, { min: 0.29 }));
        } else if (e.type === 'patio') {
          const pts = polyOf(e), h = elH(e); const s = box(pts, 0, Math.max(0.25, h), { fill: '#eceae6' }); reach(s.u0, s.u1, h);
        }
        if (e.type === 'porch') {
          const fh = elH(e), x0 = e.x - e.w / 2, x1 = e.x + e.w / 2, z0 = e.z || 0, z1 = z0 + e.d, wallH = Number(e.wallH) || 8, eave = fh + wallH, o = 1;
          if (e.floor !== 'deck') { const s = box([[x0, z0], [x1, z1]], 0, fh, { fill: '#eceae6' }); reach(s.u0, s.u1, fh); }
          const cols = api.porchColumns ? api.porchColumns(e) : [[x0, z1], [x1, z1]];
          cols.forEach(([x, z]) => box([[x - 0.25, z - 0.25], [x + 0.25, z + 0.25]], fh, eave, { min: 0.5 }));
          box([[x0, z0], [x1, z1]], eave - 0.8, eave, { fill: '#fff' });
          if (e.ptype !== 'open') box([[x0, z0], [x1, z1]], fh + 3 - 0.12, fh + 3, { fill: '#fff' });
          const p = (Number(e.pitch) > 0 ? Number(e.pitch) : e.roof === 'shed' ? 3 : 6) / 12, xc = e.x, xL = x0 - o, xR = x1 + o, zF = z1 + o, roofFill = '#d5d9e0';
          let ridge = eave;
          if (e.roof === 'shed') { const yH = eave + e.d * p, yL = eave - o * p; ridge = yH;
            poly([[xL, yH, z0], [xR, yH, z0], [xR, yL, zF], [xL, yL, zF]], { fill: roofFill });
            [xL, xR].forEach(x => poly([[x, eave, z0], [x, yH, z0], [x, yL, zF]], { fill: '#fff', near: undefined }));
          } else if (e.roof === 'hip') { const yE = eave - o * p; ridge = eave + (e.w / 2) * p; const zr = Math.max(z0, zF - (e.w / 2 + o));
            poly([[xL, yE, z0], [xc, ridge, z0], [xc, ridge, zr], [xL, yE, zF]], { fill: roofFill }); poly([[xR, yE, z0], [xc, ridge, z0], [xc, ridge, zr], [xR, yE, zF]], { fill: roofFill });
            poly([[xL, yE, zF], [xR, yE, zF], [xc, ridge, zr]], { fill: roofFill });
          } else { const yE = eave - o * p; ridge = eave + (e.w / 2) * p;                       // gable, its end facing the yard
            poly([[xL, yE, z0], [xc, ridge, z0], [xc, ridge, zF], [xL, yE, zF]], { fill: roofFill }); poly([[xR, yE, z0], [xc, ridge, z0], [xc, ridge, zF], [xR, yE, zF]], { fill: roofFill });
            poly([[x0, eave, z1], [xc, eave + (e.w / 2) * p, z1], [x1, eave, z1]], { fill: '#fff' });
          }
          const s = span([[xL, z0], [xR, zF]]); reach(s.u0, s.u1, ridge);
          if (!porchDim || ridge > porchDim.ridge) porchDim = { fh, eave, ridge };
        }
      });

      // railings, from the same runs the 3D draws
      const model = renderModel();
      (model.free.plats || []).forEach(q => (q.edges || []).forEach(ed => (ed.rails || []).forEach(r => {
        const a = [r[0], r[1]], b = [r[2], r[3]], L = dist(a, b); if (L < 0.5) return;
        const s = span([a, b]), h = q.h, wide = s.u1 - s.u0 > 0.6;
        const n = Math.max(1, Math.ceil(L / RAIL_SECTION));
        for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n; box([[x - 0.15, z - 0.15], [x + 0.15, z + 0.15]], h, h + RAIL_H + 0.1, { min: 0.3 }); }
        if (wide) {
          parts.push({ t: 'rect', u0: s.u0, u1: s.u1, y0: h + RAIL_H - 0.12, y1: h + RAIL_H, near: s.near, fill: '#fff', stroke: INK, sw: 1 });
          parts.push({ t: 'rect', u0: s.u0, u1: s.u1, y0: h + 0.25, y1: h + 0.33, near: s.near, fill: '#fff', stroke: INK, sw: 1 });
          const cable = S.build.infill === 'cable';
          if (cable) for (let k = 1; k <= 8; k++) parts.push({ t: 'line', u0: s.u0, u1: s.u1, y0: h + 0.33 + k * 0.29, y1: h + 0.33 + k * 0.29, near: s.near, stroke: INK, sw: 0.5 });
          else for (let u = s.u0 + 0.375; u < s.u1 - 0.1; u += 0.375) parts.push({ t: 'line', u0: u, u1: u, y0: h + 0.33, y1: h + RAIL_H - 0.12, near: s.near, stroke: INK, sw: 0.5 });
        }
        top = Math.max(top, h + RAIL_H); if (!railDim || h > railDim.h) railDim = { h };
      })));
      // a room walled in under a deck: sided walls up under the fascia with the editor's windows
      // (36″×60″ on a 30″ knee wall, transoms above where there's height) and door, or Eze-Breeze /
      // screen panels with a mullion every 3½′. Sides seen edge-on are just the wall.
      const GLASS = '#dbe8f3', SIDING = '#f3f1ec';
      (model.free.plats || []).filter(q => q.below && q.below !== 'ceiling').forEach(q => (q.edges || []).forEach(ed => {
        if (ed.house) return;
        const a = ed.a, b = ed.b, L = dist(a, b); if (L < 1) return;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, at = (t) => [a[0] + ux * t, a[1] + uz * t];
        const top = q.h - 0.975; if (top < 2) return;
        const s = span([a, b]), near = s.near + 0.02, faces = (s.u1 - s.u0) / L > 0.25;
        box([a, b], 0, top, { fill: q.below === 'sunroom' ? SIDING : '#fff', near });
        if (!faces) return;
        const pane = (t0, t1, y0, y1, o = {}) => { const r = span([at(t0), at(t1)]);
          parts.push({ t: 'rect', u0: r.u0, u1: r.u1, y0, y1, near: near + 0.01, fill: o.fill || GLASS, stroke: INK, sw: o.sw || 1 }); return r; };
        if (q.below === 'sunroom') {
          (ed.holes || []).forEach(h => {
            const y0 = h.door ? 0 : Math.min(30 / 12, top - 2.4), y1 = h.door ? Math.min(80 / 12, top - 0.35) : Math.min(y0 + 5, top - 0.45);
            const r = pane(h.a, h.b, y0, y1, { sw: 1.2 });
            if (h.door) parts.push({ t: 'line', u0: r.u1 - 0.35, u1: r.u1 - 0.35, y0: 3, y1: 3.4, near: near + 0.02, stroke: INK, sw: 1.6 });
            else parts.push({ t: 'line', u0: r.u0, u1: r.u1, y0: (y0 + y1) / 2, y1: (y0 + y1) / 2, near: near + 0.02, stroke: INK, sw: 0.8 });
            const room = top - 0.35 - (y1 + 0.33); if (room >= 0.67) pane(h.a, h.b, y1 + 0.33, y1 + 0.33 + Math.min(2, room));
          });
        } else {
          const n = Math.max(1, Math.ceil(L / 3.5));
          pane(0, L, 0.2, top - 0.2, { fill: q.below === 'screen' ? '#eef0f2' : GLASS });
          for (let k = 1; k < n; k++) { const r = span([at(L * k / n), at(L * k / n)]); parts.push({ t: 'line', u0: r.u0, u1: r.u0, y0: 0.2, y1: top - 0.2, near: near + 0.02, stroke: INK, sw: 1.2 }); }
        }
      }));
      // stairs: each step a riser-high box; a line under them for the stringer; a rail on four risers or more
      (model.free.stairs || []).forEach(st => {
        const dx = Math.sin(st.rot * Math.PI / 180), dz = Math.cos(st.rot * Math.PI / 180), px = dz, pz = -dx, w2 = st.w / 2, n = st.n, rise = st.rise;
        for (let k = 1; k < n; k++) { const c0 = (k - 1) * RUN, c1 = k * RUN, y1 = st.top - k * rise;
          box([[st.x + dx * c0 + px * w2, st.z + dz * c0 + pz * w2], [st.x + dx * c0 - px * w2, st.z + dz * c0 - pz * w2], [st.x + dx * c1 + px * w2, st.z + dz * c1 + pz * w2], [st.x + dx * c1 - px * w2, st.z + dz * c1 - pz * w2]], y1 - rise, y1, { fill: '#fff' }); }
        const foot = [st.x + dx * (n - 1) * RUN, st.z + dz * (n - 1) * RUN];
        [1, -1].forEach(sd => { const a = [st.x + px * w2 * sd, st.z + pz * w2 * sd], b = [foot[0] + px * w2 * sd, foot[1] + pz * w2 * sd];
          line(a, b, st.top - rise - 0.9, st.bottom - 0.2, { sw: 1 });
          if (n >= 4) { line(a, b, st.top + RAIL_H, st.bottom + rise + RAIL_H, { sw: 1.4 }); box([[b[0] - 0.15, b[1] - 0.15], [b[0] + 0.15, b[1] + 0.15]], st.bottom, st.bottom + rise + RAIL_H + 0.1, { min: 0.3 }); } });
        const s = span([[st.x + px * w2, st.z + pz * w2], [foot[0] - px * w2, foot[1] - pz * w2]]); reach(s.u0, s.u1, st.top);
      });
      if (!isFinite(lo)) { lo = -8; hi = 8; }
      // the house behind (front view) or beside (side views)
      const wallTop = Math.max(top + 3, 11);
      if (view === 'front') parts.push({ t: 'rect', u0: lo - 5, u1: hi + 5, y0: 0, y1: wallTop, near: -1e6, fill: '#f6f7f9', stroke: '#9aa3b2', sw: 0.8, house: true });
      if (view === 'left' || view === 'right') { const u = P(0, 0)[0]; parts.push({ t: 'house-edge', u, y0: 0, y1: wallTop, side: view === 'left' ? -1 : 1, near: -1e6 }); lo = Math.min(lo, u - 2); hi = Math.max(hi, u + 2); }
      // dimensions: overall width, and heights down the right-hand side
      dims.push({ t: 'h', u0: lo, u1: hi, y: Math.max(top, wallTop * 0) + 1.6, text: fmt(hi - lo) });
      let col = hi + 1.6;
      if (deckDim) { dims.push({ t: 'v', u: col, y0: 0, y1: deckDim.h, text: fmt(deckDim.h) }); if (railDim) dims.push({ t: 'v', u: col, y0: railDim.h, y1: railDim.h + RAIL_H, text: fmt(RAIL_H) }); dims.push({ t: 'v', u: col, y0: -FOOT_D, y1: 0, text: fmt(FOOT_D) }); col += 3; }
      if (porchDim) { dims.push({ t: 'v', u: col, y0: porchDim.fh, y1: porchDim.eave, text: fmt(porchDim.eave - porchDim.fh) }); dims.push({ t: 'v', u: col + 3, y0: 0, y1: porchDim.ridge, text: fmt(porchDim.ridge) }); col += 6; }
      return { parts: parts.sort((a, b) => a.near - b.near), dims, lo: lo - 6, hi: col + 1.5, top: Math.max(top, wallTop) + 3.2, bottom: -FOOT_D - 1.2, ground: [lo - 6, col + 1.5] };
    }
    // → an <svg> string, k pixels to the foot
    function elevationSVG(view, k = 16, title = true) {
      const E = elevationParts(view), W = (E.hi - E.lo) * k, H = (E.top - E.bottom) * k, X = (u) => ((u - E.lo) * k).toFixed(1), Y = (y) => ((E.top - y) * k).toFixed(1);
      const RED = '#b42318', f = 'Helvetica, Arial, sans-serif';
      let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" width="${W.toFixed(0)}" height="${H.toFixed(0)}" font-family="${f}">`;
      s += `<rect width="100%" height="100%" fill="#fff"/>`;
      E.parts.forEach(p => {
        if (p.t === 'rect') s += `<rect x="${X(p.u0)}" y="${Y(p.y1)}" width="${Math.max(0.6, (p.u1 - p.u0) * k).toFixed(1)}" height="${Math.max(0.6, (p.y1 - p.y0) * k).toFixed(1)}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.sw}"/>`;
        else if (p.t === 'line') s += `<line x1="${X(p.u0)}" y1="${Y(p.y0)}" x2="${X(p.u1)}" y2="${Y(p.y1)}" stroke="${p.stroke}" stroke-width="${p.sw}"/>`;
        else if (p.t === 'poly') s += `<polygon points="${p.pts.map(([u, y]) => `${X(u)},${Y(y)}`).join(' ')}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.sw}" stroke-linejoin="round"/>`;
        else if (p.t === 'house-edge') { s += `<line x1="${X(p.u)}" y1="${Y(p.y0)}" x2="${X(p.u)}" y2="${Y(p.y1)}" stroke="#1f2a44" stroke-width="1.6"/>`;
          for (let y = p.y0 + 0.6; y < p.y1; y += 0.9) s += `<line x1="${X(p.u)}" y1="${Y(y)}" x2="${X(p.u + p.side * 0.8)}" y2="${Y(y + 0.6)}" stroke="#9aa3b2" stroke-width="0.8"/>`;
          s += `<text x="${X(p.u + p.side * 1.1)}" y="${Y(p.y1 - 0.8)}" font-size="10" fill="#5b6475" text-anchor="${p.side < 0 ? 'end' : 'start'}">HOUSE</text>`; }
      });
      s += `<line x1="${X(E.ground[0])}" y1="${Y(0)}" x2="${X(E.ground[1])}" y2="${Y(0)}" stroke="#1f2a44" stroke-width="1.2"/>`;
      const tick = (x, y) => `<line x1="${(+x - 4).toFixed(1)}" y1="${(+y + 4).toFixed(1)}" x2="${(+x + 4).toFixed(1)}" y2="${(+y - 4).toFixed(1)}" stroke="${RED}" stroke-width="1"/>`;
      E.dims.forEach(d => {
        if (d.t === 'h') { s += `<line x1="${X(d.u0)}" y1="${Y(d.y)}" x2="${X(d.u1)}" y2="${Y(d.y)}" stroke="${RED}" stroke-width="0.8"/>` + tick(X(d.u0), Y(d.y)) + tick(X(d.u1), Y(d.y))
          + `<text x="${X((d.u0 + d.u1) / 2)}" y="${(+Y(d.y) - 5).toFixed(1)}" font-size="11" fill="${RED}" text-anchor="middle">${d.text}</text>`; }
        else { s += `<line x1="${X(d.u)}" y1="${Y(d.y0)}" x2="${X(d.u)}" y2="${Y(d.y1)}" stroke="${RED}" stroke-width="0.8"/>` + tick(X(d.u), Y(d.y0)) + tick(X(d.u), Y(d.y1))
          + `<text x="${(+X(d.u) + 7).toFixed(1)}" y="${(+Y((d.y0 + d.y1) / 2) + 4).toFixed(1)}" font-size="11" fill="${RED}">${d.text}</text>`; }
      });
      if (title) s += `<text x="8" y="16" font-size="12" font-weight="700" fill="#1f2a44">${VIEWS[view]} elevation</text>`;
      return s + '</svg>';
    }

    // ═══ The two windows ═════════════════════════════════════════════════════
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    let box = null;
    const show = (inner, wide = true) => {
      if (!box) { box = document.createElement('div'); box.className = 'photo'; box.addEventListener('click', (ev) => { if (ev.target === box) box.remove(); }); }
      box.innerHTML = `<div class="card sheets${wide ? '' : ' cat'}" role="dialog">${inner}</div>`; if (!box.isConnected) document.body.appendChild(box);
      box.querySelector('[data-close]')?.addEventListener('click', () => box.remove());
      return box;
    };
    const who = () => [api.design?.client, api.design?.address].filter(Boolean).join(' · ');
    const printDoc = (title, body, landscape = true) => {
      const w = window.open('', '_blank'); if (!w) { alert('Allow pop-ups to print.'); return; }
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${landscape ? '11in 8.5in' : '8.5in 11in'};margin:.45in}html,body{margin:0;font:12px Helvetica,Arial,sans-serif;color:#111}h1{font-size:16px;margin:0 0 2px}p{margin:0 0 8px;color:#444}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #ddd}th{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#555}td.n,th.n{text-align:right}tr.g td{background:#eef2f7;font-weight:700}svg{display:block;max-width:100%;height:auto;margin:0 auto}.pg{break-after:page;page-break-after:always}.pg:last-child{break-after:auto;page-break-after:auto}.four{display:grid;grid-template-columns:1fr 1fr;gap:.2in}small{color:#666}</style></head><body>${body}</body></html>`);
      w.document.close(); setTimeout(() => { w.focus(); w.print(); }, 300);
    };

    let tab = 'takeoff', edits = new Map();
    function openTakeoff() {
      const T = takeoff(), key = (r) => `${r.group}|${r.desc}|${r.size}`;
      const qty = (r) => edits.has(key(r)) ? edits.get(key(r)) : r.qty;
      const groups = [...new Set(T.rows.map(r => r.group))];
      const table = (print) => `<table class="tk"><thead><tr><th>Description</th><th>Size</th><th class="n">Qty</th><th>Unit</th></tr></thead><tbody>`
        + groups.map(g => `<tr class="g"><td colspan="4">${esc(g)}</td></tr>` + T.rows.filter(r => r.group === g).map(r => `<tr><td>${esc(r.desc)}</td><td>${esc(r.size)}</td><td class="n">${print ? qty(r) : `<input type="number" min="0" step="1" value="${qty(r)}" data-q="${esc(key(r))}" aria-label="Quantity, ${esc(r.desc)} ${esc(r.size)}">`}</td><td>${esc(r.unit)}</td></tr>`).join('')).join('')
        + `</tbody></table>`;
      const cutTable = () => `<table class="tk"><thead><tr><th>Piece</th><th>Cut from</th><th class="n">Cut to</th><th class="n">Qty</th></tr></thead><tbody>`
        + T.cuts.map(c => `<tr><td>${esc(c.what)}</td><td>${esc(c.size === 'board' ? 'Deck board' : c.size)} ${c.stock}′</td><td class="n">${fmt(c.cut)}</td><td class="n">${c.qty}</td></tr>`).join('') + `</tbody></table>`;
      const empty = !T.rows.length;
      const b = show(`<div class="row"><b>Material takeoff</b>
        <div class="seg" role="group" aria-label="Takeoff view"><button type="button" data-tab="takeoff" aria-pressed="${tab === 'takeoff'}">Takeoff</button><button type="button" data-tab="cuts" aria-pressed="${tab === 'cuts'}">Cut list</button></div>
        <button type="button" class="act-btn" data-csv${empty ? ' disabled' : ''}>Export</button><button type="button" class="act-btn" data-print${empty ? ' disabled' : ''}>Print</button><button type="button" class="plain" data-close>Close</button></div>`
        + (empty ? '<p class="msg">Nothing on the drawing to take off yet.</p>' : `<div class="tkwrap">${tab === 'takeoff' ? table(false) : cutTable()}</div>`));
      b.querySelectorAll('[data-tab]').forEach(x => x.addEventListener('click', () => { tab = x.dataset.tab; openTakeoff(); }));
      b.querySelectorAll('[data-q]').forEach(x => x.addEventListener('change', () => { const v = Math.max(0, Math.round(Number(x.value) || 0)); edits.set(x.dataset.q, v); x.value = v; }));
      b.querySelector('[data-print]')?.addEventListener('click', () => printDoc('Material takeoff', `<h1>Material takeoff</h1><p>${esc(who()) || '&nbsp;'}</p>${table(true)}<div class="pg"></div><h1>Cut list</h1><p>${esc(who()) || '&nbsp;'}</p>${cutTable()}<p><small>Quantities from the drawing. Check them against the permit drawings before ordering.</small></p>`, false));
      b.querySelector('[data-csv]')?.addEventListener('click', () => {
        const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = [['Group', 'Description', 'Size', 'Qty', 'Unit'].map(q).join(','), ...T.rows.map(r => [r.group, r.desc, r.size, qty(r), r.unit].map(q).join(',')), '', ['Cut list'].map(q).join(','), ['Piece', 'Cut from', 'Stock ft', 'Cut to ft', 'Qty'].map(q).join(','), ...T.cuts.map(c => [c.what, c.size === 'board' ? 'Deck board' : c.size, c.stock, c.cut.toFixed(2), c.qty].map(q).join(','))].join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `deckplus-takeoff-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); a.remove();
      });
    }
    let view = 'front';
    function openElevations() {
      const any = S.els.some(e => e.type !== 'yard' && e.type !== 'stairs');
      const one = (v, k) => elevationSVG(v, k);
      const body = !any ? '<p class="msg">Nothing on the drawing yet.</p>' : view === 'four' ? `<div class="elev four">${Object.keys(VIEWS).map(v => `<div>${one(v, 9)}</div>`).join('')}</div>` : `<div class="elev">${one(view, 18)}</div>`;
      const b = show(`<div class="row"><b>Elevations</b>
        <div class="seg" role="group" aria-label="Elevation">${[...Object.entries(VIEWS), ['four', '4-up']].map(([k, t]) => `<button type="button" data-v="${k}" aria-pressed="${view === k}">${t}</button>`).join('')}</div>
        <button type="button" class="act-btn" data-pdf${any ? '' : ' disabled'}>Export PDF</button><button type="button" class="plain" data-close>Close</button></div>${body}`);
      b.querySelectorAll('[data-v]').forEach(x => x.addEventListener('click', () => { view = x.dataset.v; openElevations(); }));
      b.querySelector('[data-pdf]')?.addEventListener('click', () => {
        const head = `<h1>Elevations</h1><p>${esc(who()) || '&nbsp;'}</p>`;
        const pages = view === 'four' ? `<div class="pg">${head}<div class="four">${Object.keys(VIEWS).map(v => `<div>${one(v, 14)}</div>`).join('')}</div></div>` : Object.keys(VIEWS).map(v => `<div class="pg">${head}${one(v, 22)}</div>`).join('');
        printDoc('Elevations', pages + '<small>Heights from the drawing. Not to scale.</small>');
      });
    }
    return { frameOf, takeoff, elevationParts, elevationSVG, openTakeoff, openElevations };
  };
})();
