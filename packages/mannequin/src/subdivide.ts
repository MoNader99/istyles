/**
 * Catmull-Clark subdivision of a quad mesh as a fixed sparse operator: every new vertex is a weighted sum of old ones.
 * Built once per topology, then applied to positions (each time the shape changes) and to skin weights (once), so the
 * smooth body costs a few milliseconds to reshape. Open edges (the garment helpers' hems) use the boundary rules.
 */
export type Subdivision = {
  /** old vertex ids used by the mesh (the mesh may use a slice of a larger vertex array) */
  used: Uint32Array;
  /** CSR rows over `used`-local ids */
  rowStart: Uint32Array;
  col: Uint32Array;
  w: Float32Array;
  vertexCount: number;
  /** triangles of the subdivided mesh (two per new quad) */
  index: Uint32Array;
  /** the new quads, for another level */
  quads: Uint32Array;
};

export function catmullClark(quadsIn: Uint32Array): Subdivision {
  // compact the used vertices
  const map = new Map<number, number>();
  const usedList: number[] = [];
  const quads = new Uint32Array(quadsIn.length);
  for (let i = 0; i < quadsIn.length; i++) {
    let k = map.get(quadsIn[i]);
    if (k === undefined) { k = usedList.length; map.set(quadsIn[i], k); usedList.push(quadsIn[i]); }
    quads[i] = k;
  }
  const n = usedList.length, F = quads.length / 4;
  // edges
  const edgeId = new Map<number, number>();
  const ea: number[] = [], eb: number[] = [], ef: number[][] = [];
  const faceEdges = new Uint32Array(F * 4);
  const key = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < 4; k++) {
      const a = quads[f * 4 + k], b = quads[f * 4 + ((k + 1) & 3)];
      const kk = key(a, b);
      let e = edgeId.get(kk);
      if (e === undefined) { e = ea.length; edgeId.set(kk, e); ea.push(a); eb.push(b); ef.push([]); }
      ef[e].push(f);
      faceEdges[f * 4 + k] = e;
    }
  }
  const E = ea.length;
  // per-vertex incident faces and edges
  const vFaces: number[][] = Array.from({ length: n }, () => []);
  const vEdges: number[][] = Array.from({ length: n }, () => []);
  for (let f = 0; f < F; f++) for (let k = 0; k < 4; k++) vFaces[quads[f * 4 + k]].push(f);
  for (let e = 0; e < E; e++) { vEdges[ea[e]].push(e); vEdges[eb[e]].push(e); }

  const rows: Map<number, number>[] = [];
  const add = (row: Map<number, number>, v: number, w: number) => row.set(v, (row.get(v) ?? 0) + w);
  const facePoint = (row: Map<number, number>, f: number, w: number) => { for (let k = 0; k < 4; k++) add(row, quads[f * 4 + k], w / 4); };
  // new vertex order: [original points n][edge points E][face points F]
  for (let v = 0; v < n; v++) {
    const row = new Map<number, number>();
    const bEdges = vEdges[v].filter((e) => ef[e].length === 1);
    if (bEdges.length >= 2) {
      // boundary vertex: (u1 + 6v + u2) / 8 along the open edge
      add(row, v, 6 / 8);
      for (const e of bEdges.slice(0, 2)) add(row, ea[e] === v ? eb[e] : ea[e], 1 / 8);
    } else {
      const val = vEdges[v].length;
      // (F + 2R + (val - 3) v) / val, F the average face point, R the average edge midpoint
      for (const f of vFaces[v]) facePoint(row, f, 1 / (val * vFaces[v].length));
      for (const e of vEdges[v]) { add(row, ea[e], 1 / (val * val)); add(row, eb[e], 1 / (val * val)); }
      add(row, v, (val - 3) / val);
    }
    rows.push(row);
  }
  for (let e = 0; e < E; e++) {
    const row = new Map<number, number>();
    if (ef[e].length === 2) {
      add(row, ea[e], 1 / 4); add(row, eb[e], 1 / 4);
      facePoint(row, ef[e][0], 1 / 4); facePoint(row, ef[e][1], 1 / 4);
    } else { add(row, ea[e], 1 / 2); add(row, eb[e], 1 / 2); }
    rows.push(row);
  }
  for (let f = 0; f < F; f++) { const row = new Map<number, number>(); facePoint(row, f, 1); rows.push(row); }

  let nnz = 0;
  for (const r of rows) nnz += r.size;
  const rowStart = new Uint32Array(rows.length + 1), col = new Uint32Array(nnz), w = new Float32Array(nnz);
  let p = 0;
  rows.forEach((r, i) => { rowStart[i] = p; for (const [c, x] of r) { col[p] = c; w[p] = x; p++; } });
  rowStart[rows.length] = p;

  const nq = new Uint32Array(F * 16), idx = new Uint32Array(F * 24);
  for (let f = 0; f < F; f++) {
    const fp = n + E + f;
    for (let k = 0; k < 4; k++) {
      const v = quads[f * 4 + k];
      const eNext = n + faceEdges[f * 4 + k], ePrev = n + faceEdges[f * 4 + ((k + 3) & 3)];
      nq.set([v, eNext, fp, ePrev], f * 16 + k * 4);
      idx.set([v, eNext, fp, v, fp, ePrev], f * 24 + k * 6);
    }
  }
  return { used: Uint32Array.from(usedList), rowStart, col, w, vertexCount: rows.length, index: idx, quads: nq };
}

/** Applies the operator to `stride`-wide values of the full vertex array (e.g. positions, stride 3). */
export function subdivideValues(s: Subdivision, values: Float32Array<ArrayBufferLike>, stride: number, out: Float32Array<ArrayBufferLike> = new Float32Array(s.vertexCount * stride)) {
  const { used, rowStart, col, w } = s;
  for (let r = 0; r < s.vertexCount; r++) {
    const o = r * stride;
    for (let k = 0; k < stride; k++) out[o + k] = 0;
    for (let p = rowStart[r]; p < rowStart[r + 1]; p++) {
      const src = used[col[p]] * stride, x = w[p];
      for (let k = 0; k < stride; k++) out[o + k] += values[src + k] * x;
    }
  }
  return out;
}

/** Skin weights through the operator: blended per bone, then the strongest four kept and renormalised. */
export function subdivideSkin(s: Subdivision, index: Uint8Array, weight: Float32Array) {
  const outI = new Uint16Array(s.vertexCount * 4), outW = new Float32Array(s.vertexCount * 4);
  const acc = new Map<number, number>();
  for (let r = 0; r < s.vertexCount; r++) {
    acc.clear();
    for (let p = s.rowStart[r]; p < s.rowStart[r + 1]; p++) {
      const src = s.used[s.col[p]] * 4, x = s.w[p];
      for (let k = 0; k < 4; k++) {
        const wt = weight[src + k];
        if (wt > 0) acc.set(index[src + k], (acc.get(index[src + k]) ?? 0) + wt * x);
      }
    }
    const top = [...acc.entries()].filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((a, e) => a + e[1], 0) || 1;
    top.forEach(([b, wt], k) => { outI[r * 4 + k] = b; outW[r * 4 + k] = wt / sum; });
    if (!top.length) outW[r * 4] = 1;
  }
  return { index: outI, weight: outW };
}
