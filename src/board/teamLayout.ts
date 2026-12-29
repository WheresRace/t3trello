import { isOpenLane, laneOf, owners, same, type Card, type Person } from "./model.ts";

export type MemberNode = { person: Person; assignable: boolean; work: Card[] };
export type Point = { x: number; y: number };
export type Group = Point & { key: string; member: MemberNode | null; cards: Card[] };
export type Leaf = Point & { card: Card; keys: string[] };

export function teamFor(candidates: readonly Person[], cards: Card[], viewer: string | null) {
  const users = new Map<string, MemberNode>();
  for (const p of candidates)
    users.set(p.login.toLowerCase(), { person: p, assignable: true, work: [] });
  for (const card of cards) {
    if (!isOpenLane(laneOf(card))) continue;
    for (const p of owners(card)) {
      const id = p.login.toLowerCase();
      const node = users.get(id) ?? { person: p, assignable: false, work: [] };
      node.work.push(card);
      if (!node.person.avatarUrl && p.avatarUrl) node.person = p;
      users.set(id, node);
    }
  }
  return [...users.values()].sort(
    (a, b) =>
      Number(same(b.person.login, viewer)) - Number(same(a.person.login, viewer)) ||
      a.person.login.localeCompare(b.person.login),
  );
}

type Body = Point & { w: number; h: number; weight: number };
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// Resolve rectangles rather than just points so captions keep their own space.
// Start from stable orbits, then relax overlaps without a continuous animation loop.
function spread(objects: Body[], width: number, height: number) {
  for (let pass = 0; pass < 54; pass++) {
    let moving = false;
    const sorted = objects.slice().sort((p, q) => p.x - q.x);
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]!;
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j]!;
        const dx = b.x - a.x;
        if (dx > 188) break;
        const dy = b.y - a.y;
        const overlapX = a.w + b.w - Math.abs(dx),
          overlapY = a.h + b.h - Math.abs(dy);
        if (overlapX <= 0.1 || overlapY <= 0.1) continue;
        const force = 1.05 / (a.weight + b.weight);
        if (overlapX < overlapY) {
          const push = overlapX * (dx < 0 ? -1 : 1) * force;
          a.x -= push * a.weight;
          b.x += push * b.weight;
        } else {
          const push = overlapY * (dy < 0 ? -1 : 1) * force;
          a.y -= push * a.weight;
          b.y += push * b.weight;
        }
        moving = true;
      }
      a.x = clamp(a.x, -width / 2 + a.w, width / 2 - a.w);
      a.y = clamp(a.y, -height / 2 + a.h, height / 2 - a.h);
    }
    if (!moving) break;
  }
}

export const poolKey = ":unclaimed";
export function layoutGraph(team: MemberNode[], cards: Card[], w: number, h: number) {
  const open = cards.filter((card) => isOpenLane(laneOf(card)));
  const unclaimed = open.filter((c) => c.kind === "issue" && !c.assignees.length);
  const byNumber = new Set(open.map((c) => c.number));
  const people = team.map((m) => ({
    key: m.person.login,
    member: m,
    cards: m.work.filter((c) => byNumber.has(c.number)),
  }));
  const groups: Array<Group & Body> = [];
  const order = [
    ...(unclaimed.length ? [{ key: poolKey, member: null, cards: unclaimed }] : []),
    ...people,
  ];
  const area = Math.max(1, order.length) * 38300 + open.length * 21800 + 38000;
  const ratio = clamp(w / Math.max(250, h), 0.62, 2.2);
  const width = Math.max(500, Math.sqrt(area * ratio), Math.min(w - 56, 1300));
  const height = Math.max(445, area / width, Math.min(h - 100, 940));
  const root: Body = { x: 0, y: 0, w: 79, h: 65, weight: 0 };
  for (const [i, item] of order.entries()) {
    const t = Math.PI + ((i + 0.06) * Math.PI * 2) / order.length;
    // On large projects distribute teammates over concentric rings.
    const r =
      order.length <= 8
        ? 0.3 + Math.sin(i * 9) * 0.022
        : 0.16 + 0.28 * Math.sqrt(((i * 7.27) % order.length) / order.length);
    groups.push({
      ...item,
      x: width * r * Math.cos(t),
      y: height * r * Math.sin(t),
      w: 74,
      h: 74,
      weight: 0.55,
    });
  }
  const index = new Map(groups.map((g) => [g.key.toLowerCase(), g]));
  const leaves: Array<Leaf & Body> = [];
  for (const card of open) {
    const parents = owners(card)
      .map((p) => index.get(p.login.toLowerCase()))
      .filter((p) => !!p);
    if (!parents.length && index.has(poolKey)) parents.push(index.get(poolKey)!);
    const keys = parents.map((p) => p.key);
    const anchor = parents[0];
    let x = 0,
      y = 0;
    if (parents.length > 1) {
      x = parents.reduce((s, p) => s + p.x, 0) / parents.length;
      y = parents.reduce((s, p) => s + p.y, 0) / parents.length;
    } else if (anchor) {
      const n = anchor.cards.length;
      const k = anchor.cards.findIndex((c) => c.number === card.number);
      const slots = Math.min(n, 6);
      const angle =
        Math.atan2(anchor.y, anchor.x) +
        ((k % slots) - (slots - 1) / 2) * Math.min(4.4 / slots, 1.8) +
        (n === 1 ? 0.35 : 0);
      const radius = 161 + Math.floor(k / 6) * 102;
      x = anchor.x + radius * Math.cos(angle);
      y = anchor.y + radius * 0.85 * Math.sin(angle);
    }
    leaves.push({ card, keys, x, y, w: 79, h: 43, weight: 1 });
  }
  spread([root, ...groups, ...leaves], width, height);
  return { groups, leaves, width, height };
}

export function offsetGraph(
  layout: ReturnType<typeof layoutGraph>,
  offsets: Record<string, Point>,
) {
  const displaced = (p: Point, k: string) => ({
    ...p,
    x: p.x + (offsets[k]?.x ?? 0),
    y: p.y + (offsets[k]?.y ?? 0),
  });
  const groups = layout.groups.map((p) => ({ ...p, ...displaced(p, p.key) }));
  const leaves = layout.leaves.map((p) => {
    const x = p.keys.reduce((s, k) => s + (offsets[k]?.x ?? 0), 0) / Math.max(p.keys.length, 1);
    const y = p.keys.reduce((s, k) => s + (offsets[k]?.y ?? 0), 0) / Math.max(p.keys.length, 1);
    return { ...p, x: p.x + x, y: p.y + y };
  });
  return { groups, leaves };
}
export function mayAssign(node: MemberNode, card: Card | undefined) {
  return (
    !!card &&
    node.assignable &&
    card.kind === "issue" &&
    card.assignees.length < 10 &&
    card.state.category === "open" &&
    !card.assignees.some((a) => same(a.login, node.person.login))
  );
}
