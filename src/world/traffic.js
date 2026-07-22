// Traffic lane graph — nodes, directed edges, spawn/despawn. Loops migrate in.

import { TILE } from './map.js';

let _nid = 1;
export function nextTrafficId(prefix = 'n') {
  return `${prefix}${_nid++}`;
}

export function emptyTrafficGraph() {
  return { nodes: [], edges: [], spawns: [], despawns: [] };
}

/** Convert legacy closed polylines into a directed lane graph. */
export function graphFromLoops(loops = []) {
  const g = emptyTrafficGraph();
  for (let li = 0; li < loops.length; li++) {
    const loop = loops[li];
    const pts = loop.pts || [];
    if (pts.length < 2) continue;
    const nodeIds = [];
    for (let i = 0; i < pts.length; i++) {
      const id = nextTrafficId('n');
      g.nodes.push({
        id, x: pts[i][0] * TILE, y: pts[i][1] * TILE,
        kind: 'waypoint',
      });
      nodeIds.push(id);
    }
    const closed = loop.closed !== false;
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = nodeIds[i], b = nodeIds[(i + 1) % nodeIds.length];
      g.edges.push({
        id: nextTrafficId('e'), from: a, to: b,
        speed: 72, lane: 0,
      });
    }
    if (nodeIds.length) {
      g.spawns.push({ nodeId: nodeIds[0], rate: 1 });
      if (closed) g.despawns.push({ nodeId: nodeIds[0] });
      else g.despawns.push({ nodeId: nodeIds[nodeIds.length - 1] });
    }
  }
  return g;
}

export function ensureTrafficGraph(docOrWorld) {
  // Prefer existing graph; only migrate from legacy loops once.
  if (docOrWorld.trafficGraph?.nodes?.length) return docOrWorld.trafficGraph;
  if (docOrWorld.trafficGraph?._migrated) return docOrWorld.trafficGraph;
  const loops = docOrWorld.trafficLoops || [];
  const g = graphFromLoops(loops);
  g._migrated = true;
  docOrWorld.trafficGraph = g;
  return g;
}

/** Build runtime path samples from graph (edge chains as loops when cyclic). */
export function buildGraphRoutes(graph) {
  if (!graph?.nodes?.length) return [];
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Map();
  for (const e of graph.edges || []) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
  }
  // Prefer routes starting at spawn nodes; fall back to all nodes
  const starts = (graph.spawns || []).map((s) => s.nodeId).filter((id) => byId.has(id));
  const seed = starts.length ? starts : graph.nodes.map((n) => n.id);
  const routes = [];
  const usedEdges = new Set();
  for (const start of seed) {
    const pts = [];
    const edgeList = [];
    let cur = start;
    const seen = new Set();
    pts.push([byId.get(cur).x, byId.get(cur).y]);
    for (let guard = 0; guard < 256; guard++) {
      const outs = (out.get(cur) || []).filter((e) => !seen.has(e.id));
      if (!outs.length) break;
      const e = outs[0];
      seen.add(e.id);
      usedEdges.add(e.id);
      edgeList.push(e);
      const next = byId.get(e.to);
      if (!next) break;
      pts.push([next.x, next.y]);
      cur = e.to;
      if (cur === start && pts.length > 2) break;
    }
    if (pts.length >= 2) {
      const closed = cur === start && pts.length > 2;
      routes.push({
        pts: pts.map(([x, y]) => [x / TILE, y / TILE]),
        closed,
        speeds: edgeList.map((e) => e.speed || 72),
        edges: edgeList,
      });
    }
  }
  // leftover edges as tiny routes
  for (const e of graph.edges || []) {
    if (usedEdges.has(e.id)) continue;
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    routes.push({
      pts: [[a.x / TILE, a.y / TILE], [b.x / TILE, b.y / TILE]],
      closed: false,
      speeds: [e.speed || 72],
      edges: [e],
    });
  }
  return routes;
}

export function validateTrafficGraph(graph, errors, warnings) {
  if (!graph) { warnings.push('No traffic graph'); return; }
  const byId = new Map((graph.nodes || []).map((n) => [n.id, n]));
  if (!(graph.nodes || []).length) { warnings.push('Traffic graph has no nodes'); return; }
  for (const e of graph.edges || []) {
    if (!byId.has(e.from) || !byId.has(e.to)) {
      errors.push(`Traffic edge ${e.id} has invalid node reference`);
    }
  }
  const out = new Map();
  for (const e of graph.edges || []) {
    if (!out.has(e.from)) out.set(e.from, 0);
    out.set(e.from, out.get(e.from) + 1);
  }
  for (const s of graph.spawns || []) {
    if (!byId.has(s.nodeId)) errors.push(`Traffic spawn references missing node ${s.nodeId}`);
    else if (!out.get(s.nodeId)) warnings.push(`Traffic spawn ${s.nodeId} has no outgoing lane`);
  }
  for (const d of graph.despawns || []) {
    if (!byId.has(d.nodeId)) errors.push(`Traffic despawn references missing node ${d.nodeId}`);
  }
  // dead-ends (nodes with in but no out, that aren't despawns)
  const inn = new Set((graph.edges || []).map((e) => e.to));
  const despawn = new Set((graph.despawns || []).map((d) => d.nodeId));
  for (const n of graph.nodes || []) {
    if (inn.has(n.id) && !out.get(n.id) && !despawn.has(n.id)) {
      warnings.push(`Traffic dead-end at node ${n.id} (no despawn)`);
    }
  }
  // disconnected: nodes with neither edges
  for (const n of graph.nodes || []) {
    const has = (graph.edges || []).some((e) => e.from === n.id || e.to === n.id);
    if (!has) warnings.push(`Disconnected traffic node ${n.id}`);
  }
}

export function addTrafficNode(graph, x, y, kind = 'waypoint') {
  const n = { id: nextTrafficId('n'), x, y, kind };
  graph.nodes.push(n);
  return n;
}

export function connectTrafficNodes(graph, fromId, toId, opts = {}) {
  const e = {
    id: nextTrafficId('e'), from: fromId, to: toId,
    speed: opts.speed ?? 72, lane: opts.lane ?? 0,
  };
  graph.edges.push(e);
  return e;
}

export function disconnectTrafficEdge(graph, edgeId) {
  const i = (graph.edges || []).findIndex((e) => e.id === edgeId);
  if (i < 0) return null;
  return graph.edges.splice(i, 1)[0];
}

/** Add reverse lane offset slightly for visual separation. */
export function addOppositeLane(graph, edge, offsetPx = 10) {
  if (!edge) return null;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const a = byId.get(edge.from), b = byId.get(edge.to);
  if (!a || !b) return null;
  // reuse same nodes; opposite is reverse directed edge on lane 1
  const existing = (graph.edges || []).find((e) => e.from === edge.to && e.to === edge.from && e.lane === 1);
  if (existing) return existing;
  return connectTrafficNodes(graph, edge.to, edge.from, {
    speed: edge.speed ?? 72,
    lane: 1,
  });
}

/** Pick nearest edge within maxDist (world pixels). */
export function pickTrafficEdge(graph, x, y, maxDist = 14) {
  const byId = new Map((graph.nodes || []).map((n) => [n.id, n]));
  let best = null, bestD = maxDist;
  for (const e of graph.edges || []) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((x - a.x) * dx + (y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + dx * t, py = a.y + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) { bestD = d; best = e; }
  }
  return best;
}

export function removeTrafficNode(graph, nodeId) {
  graph.nodes = graph.nodes.filter((n) => n.id !== nodeId);
  graph.edges = graph.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
  graph.spawns = (graph.spawns || []).filter((s) => s.nodeId !== nodeId);
  graph.despawns = (graph.despawns || []).filter((d) => d.nodeId !== nodeId);
}

/** Auto-connect nearby nodes that sit on intersecting road corridors (simple junction). */
export function autoConnectNearby(graph, maxDist = 48) {
  const added = [];
  const nodes = graph.nodes || [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > maxDist || d < 4) continue;
      const has = (graph.edges || []).some((e) =>
        (e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id));
      if (has) continue;
      added.push(connectTrafficNodes(graph, a.id, b.id, { speed: 55 }));
      added.push(connectTrafficNodes(graph, b.id, a.id, { speed: 55, lane: 1 }));
    }
  }
  return added;
}
