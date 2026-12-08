// The roof over a house drawn by its outline, shared by the design editor (roof lines on the
// plan) and the 3D view (the roof itself). Plan feet: x across, z toward the yard.
//
// A house is one or more parts (house.roof.parts, from Google's measurements; or the outline
// alone): each part its walls (pts), how much lower its eaves sit than the main eaves (drop, ft),
// its pitch (rise per 12, null: the house's), and per side: a gable end, a side that abuts a taller
// part (`abut`: the roof runs into that wall), or else an eave. A part can be a shed roof (`shed`:
// the side its one plane drains to). The roof is every eave's plane at the pitch, meeting in hips,
// valleys and ridges: the straight skeleton of the eave line (straight-skeleton, CGAL), with each
// gable's hip face stood up into a wall.
/* global SkeletonBuilder */
(function () {
  const HR = { ready: false };
  const waiting = [];
  HR.whenReady = (f) => { if (HR.ready) f(); else waiting.push(f); };
  if (window.SkeletonBuilder) SkeletonBuilder.init().then(() => { HR.ready = true; waiting.splice(0).forEach(f => { try { f(); } catch (e) { console.error(e); } }); }).catch(() => {});

  const area = (P) => P.reduce((a, p, i) => { const q = P[(i + 1) % P.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  HR.key = (o) => JSON.stringify(o);
  const inside = (P, x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  HR.inside = inside;
  // each side's outward normal (plan x, z)
  HR.normals = (P) => P.map((a, i) => {
    const b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return inside(P, m[0] + n[0] * 0.05, m[1] + n[1] * 0.05) ? [-n[0], -n[1]] : n;
  });
  // Gable ends by the roof style: side gables on the sides that face left or right, front gables
  // on the ones that face the yard or the street (sides 6′ and longer); none on a hip roof.
  HR.styleGables = (P, style) => HR.normals(P).map((n, i) => {
    const a = P[i], b = P[(i + 1) % P.length]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 6) return false;
    return style === 'gable-side' ? Math.abs(n[0]) > 0.9 : style === 'gable-front' ? Math.abs(n[1]) > 0.9 : false;
  });
  // The parts to build, or null (no outline, or a box house: a gable roof drawn without Google).
  HR.parts = (hs) => {
    const o = hs?.outline; if (!Array.isArray(o) || o.length < 3) return null;
    const r = hs.roof;
    if (r && r.key === HR.key(o) && Array.isArray(r.parts) && r.parts.length) return r.parts;
    if (hs.roofStyle === 'hip' || r) return [{ pts: o, drop: 0, gables: HR.styleGables(o, hs.roofStyle || 'hip') }];
    return null;
  };

  // P moved out by d[i] on side i (CCW ring in x, y); corners where the moved sides meet.
  const offset = (P, d) => {
    const n = P.length, L = P.map((a, i) => { const b = P[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], o = [u[1], -u[0]];
      return { p: [a[0] + o[0] * d[i], a[1] + o[1] * d[i]], u }; });
    return P.map((p, i) => { const A = L[(i + n - 1) % n], B = L[i], den = A.u[0] * B.u[1] - A.u[1] * B.u[0];
      if (Math.abs(den) < 1e-6) return B.p;
      const t = ((B.p[0] - A.p[0]) * B.u[1] - (B.p[1] - A.p[1]) * B.u[0]) / den; return [A.p[0] + A.u[0] * t, A.p[1] + A.u[1] * t]; });
  };
  const skelCache = new Map();
  const skeleton = (ring) => {
    const key = JSON.stringify(ring); if (skelCache.has(key)) return skelCache.get(key);
    let out = null;
    try { const r = SkeletonBuilder.buildFromPolygon([[...ring, ring[0]]]); if (r) out = r.polygons.map(poly => poly.map(i => [...r.vertices[i]])); } catch { out = null; }
    if (skelCache.size > 60) skelCache.clear();
    skelCache.set(key, out); return out;
  };

  // A part's roof, overhang o (ft) at its eaves and gables. → {
  //   walls: the wall line (plan x, z) — sides that abut a taller part run on into it,
  //   eave: the roof's edge (plan x, z),
  //   faces: the roof's planes, each [[x, z, t]…] (t: feet in from the eave; height = t × pitch),
  //   sides: per side { kind: 'eave' | 'gable' | 'abut', a, b (its eave corners), wa, wb (its wall
  //          corners), top: the roof's edge along a gable, [[x, z, t]…] from a to b },
  //   lines: the ridges, hips and valleys on the plan, [[x1, z1, x2, z2]…] } — or null.
  HR.roof = (part, o = 1) => {
    if (!HR.ready || !part || !Array.isArray(part.pts) || part.pts.length < 3) return null;
    const n = part.pts.length;
    let P = part.pts.map(([x, z]) => [x, -z]), map = (i) => i;
    if (area(P) < 0) { P = P.reverse(); map = (i) => (n - 2 - i + 2 * n) % n; }     // side i of the CCW ring is side map(i) of the part
    const kind = P.map((_, i) => { const j = map(i); return part.abut?.[j] ? 'abut' : part.shed != null ? (j === part.shed ? 'eave' : 'gable') : part.gables?.[j] ? 'gable' : 'eave'; });
    // a side against a taller part runs on under it (hidden in its walls) far enough for the roof to rise into them
    const dA = 2.5 + Math.min(8, Math.sqrt(Math.abs(area(P))) / 2);
    const W = offset(P, kind.map(k => (k === 'abut' ? dA : 0))), E = offset(P, kind.map(k => (k === 'abut' ? dA : o)));
    const side = (i) => { const a = E[i], b = E[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; return { a, b, L, u, nin: [-u[1], u[0]] }; };
    let faces = [];
    if (part.shed != null) {
      // one plane: up from the drained side
      const i0 = kind.indexOf('eave'); if (i0 < 0) return null;
      const s0 = side(i0), t = (v) => Math.max(0, (v[0] - s0.a[0]) * s0.nin[0] + (v[1] - s0.a[1]) * s0.nin[1]);
      faces = [E.map(v => [v[0], v[1], t(v)])];
    } else {
      const sk = skeleton(E); if (!sk) return null;
      // each face's side: its two corners on the eave line
      const own = sk.map(f => { const low = f.filter(v => v[2] < 1e-6); if (low.length < 2) return -1;
        let best = -1, bd = Infinity;
        for (let i = 0; i < n; i++) { const a = E[i], b = E[(i + 1) % n], d = Math.min(Math.hypot(low[0][0] - a[0], low[0][1] - a[1]) + Math.hypot(low[1][0] - b[0], low[1][1] - b[1]), Math.hypot(low[0][0] - b[0], low[0][1] - b[1]) + Math.hypot(low[1][0] - a[0], low[1][1] - a[1])); if (d < bd) { bd = d; best = i; } }
        return bd < 0.05 ? best : -1; });
      // a gable: its face's upper corners moved straight out onto the eave line (heights kept), so
      // the planes beside it run to the end and the face stands up as a wall. Only a plain end
      // (its top shared with just the planes on the two sides beside it); anywhere else moving
      // its top would bend other planes out of shape, so that side stays a hip.
      const moved = new Map(), K = (v) => `${v[0].toFixed(4)},${v[1].toFixed(4)}`;
      const usedBy = new Map(); sk.forEach((f, fi) => f.forEach(v => { if (v[2] < 1e-6) return; const k2 = K(v); if (!usedBy.has(k2)) usedBy.set(k2, new Set()); usedBy.get(k2).add(own[fi]); }));
      sk.forEach((f, fi) => { const i = own[fi]; if (i < 0 || kind[i] !== 'gable') return;
        const ok = new Set([i, (i + n - 1) % n, (i + 1) % n]);
        if (!f.filter(v => v[2] >= 1e-6).every(v => [...usedBy.get(K(v))].every(j => ok.has(j)))) kind[i] = 'eave'; });
      // two gables side by side would pull the same corner two ways: the shorter stays a hip
      kind.forEach((k, i) => { const j = (i + 1) % n; if (k === 'gable' && kind[j] === 'gable') { if (side(i).L < side(j).L) kind[i] = 'eave'; else kind[j] = 'eave'; } });
      sk.forEach((f, fi) => { const i = own[fi]; if (i < 0 || kind[i] !== 'gable') return; const s = side(i);
        f.forEach(v => { if (v[2] < 1e-6 || moved.has(K(v))) return; const d = (v[0] - s.a[0]) * s.nin[0] + (v[1] - s.a[1]) * s.nin[1]; moved.set(K(v), [v[0] - s.nin[0] * d, v[1] - s.nin[1] * d, v[2]]); }); });
      faces = sk.filter((f, fi) => own[fi] < 0 || kind[own[fi]] !== 'gable').map(f => f.map(v => moved.get(K(v)) || v));
    }
    // along each gable or abutting side: the roof's edge on the eave line, a → b
    const sides = kind.map((k, i) => {
      const s = side(i), out = { kind: k, a: s.a, b: s.b, wa: W[i], wb: W[(i + 1) % n], top: null };
      if (k !== 'gable') return out;
      const on = new Map();
      faces.forEach(f => f.forEach(v => { const d = Math.abs((v[0] - s.a[0]) * s.nin[0] + (v[1] - s.a[1]) * s.nin[1]), u = (v[0] - s.a[0]) * s.u[0] + (v[1] - s.a[1]) * s.u[1];
        if (d < 0.02 && u > -0.02 && u < s.L + 0.02) on.set(u.toFixed(3), [v[0], v[1], v[2], u]); }));
      out.top = [...on.values()].sort((p, q) => p[3] - q[3]).map(v => [v[0], v[1], v[2]]);
      if (out.top.length < 2) out.top = [[s.a[0], s.a[1], 0], [s.b[0], s.b[1], 0]];
      return out;
    });
    // the plan's roof lines: every edge of a plane not on the eave line
    const seen = new Set(), lines = [], onEdge = (p, q) => sides.some(s => { const S2 = side(sides.indexOf(s)); const d = (v) => Math.abs((v[0] - S2.a[0]) * S2.nin[0] + (v[1] - S2.a[1]) * S2.nin[1]); return d(p) < 0.02 && d(q) < 0.02; });
    faces.forEach(f => f.forEach((p, i) => { const q = f[(i + 1) % f.length]; if (p[2] < 1e-6 && q[2] < 1e-6) return; if (onEdge(p, q)) return;
      const k1 = `${p[0].toFixed(2)},${p[1].toFixed(2)}`, k2 = `${q[0].toFixed(2)},${q[1].toFixed(2)}`, key = k1 < k2 ? k1 + k2 : k2 + k1; if (seen.has(key) || k1 === k2) return; seen.add(key);
      lines.push([p[0], -p[1], q[0], -q[1]]); }));
    const Z = (v) => (v.length > 2 ? [v[0], -v[1], v[2]] : [v[0], -v[1]]);
    return { walls: W.map(Z), eave: E.map(Z), faces: faces.map(f => f.map(Z)), sides: sides.map(s => ({ ...s, a: Z(s.a), b: Z(s.b), wa: Z(s.wa), wb: Z(s.wb), top: s.top && s.top.map(Z) })), lines };
  };
  window.HouseRoof = HR;
})();
