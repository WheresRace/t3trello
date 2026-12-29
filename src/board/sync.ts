import {
  same,
  visibleCards,
  type Card,
  type GitHub,
  type PageCursors,
  type Snapshot,
  type UpdateRef,
} from "./model.ts";
import {
  briefUpdate,
  localSummaries,
  refreshHistoryAfter,
  type CachedBoard,
  type SummaryStore,
} from "./cache.ts";
import { cardsInUpdate, parseUpdate, readMembers, type Update } from "./updates.ts";

type Frame = {
  snapshot: Snapshot;
  tracking: Update | null;
  cached: boolean;
};
type Request = {
  github: GitHub;
  selection: number | null;
  repository: boolean;
  signal: AbortSignal;
  publish: (frame: Frame) => void;
  force?: boolean;
  store?: SummaryStore;
};

// Give the panel a paint opportunity and stop immediately if the user switches away.
function yieldToPanel(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const resume = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", resume);
      resolve();
    };
    const timer = setTimeout(resume, 36);
    signal.addEventListener("abort", resume, { once: true });
    if (signal.aborted) resume();
  });
}

export async function syncBoard({
  github,
  selection,
  repository,
  signal,
  publish,
  force = false,
  store = localSummaries,
}: Request) {
  signal.throwIfAborted();
  const full = repository || selection === null;
  const keyFor = (viewer: string) =>
    JSON.stringify([github.cacheScope, viewer.toLowerCase(), full ? "all" : selection]);
  let cached: CachedBoard | undefined;
  let key: string | undefined;
  const lookup = async (viewer: string) => {
    if (!github.cacheScope || signal.aborted) return;
    key = keyFor(viewer);
    try {
      cached = await store.get(key, signal);
    } catch {
      /* The network still works without a cache. */
    }
  };

  // The live tracker confirms the signed-in identity and the exact membership before
  // even a warm board is displayed. Saved snapshots are never a source of permissions.
  async function openUpdate() {
    if (selection === null) return null;
    const group = parseUpdate(await github.issue(selection, signal));
    signal.throwIfAborted();
    if (group.number !== selection)
      throw new Error("GitHub returned a different update. Refresh the board.");
    const viewer = group.issue.viewer;
    if (viewer && !full) {
      await lookup(viewer);
      signal.throwIfAborted();
      if (cached) {
        const cards = cardsInUpdate(cached.cards, group);
        if (cards.length)
          publish({
            tracking: group,
            cached: true,
            snapshot: { cards, viewer, updates: cached.updates, warnings: [] },
          });
      }
    }
    return group;
  }

  const [first, tracking] = await Promise.all([github.list(undefined, signal), openUpdate()]);
  signal.throwIfAborted();
  let viewer = tracking?.issue.viewer ?? first.viewer;
  if (first.viewer && viewer && !same(first.viewer, viewer))
    throw new Error("The GitHub account changed. Refresh the board.");
  if (!key && viewer && !first.warnings.length) await lookup(viewer);
  signal.throwIfAborted();
  const cards = new Map<number, Card>();
  const groups = new Map<number, UpdateRef>();
  const warnings = new Set(first.warnings);
  const wanted = new Map(tracking?.members.map((m) => [m.number, m.kind]));
  const needed = (c: Card) => full || wanted.get(c.number) === c.kind;
  const cachedRows = new Map(cached?.cards.filter(needed).map((card) => [card.number, card]));
  const firstSeen = new Map(first.cards.map((c) => [c.number, c]));
  const warm =
    !!cached && !force && !warnings.size && Date.now() - cached.verifiedAt < refreshHistoryAfter;
  let reused = false;
  // A page boundary must overlap an unchanged row before we reuse its older history.
  // If a lot changed in the meantime, walk the cursors to avoid gaps.
  const overlaps = new Set(
    first.cards
      .filter((row) => cachedRows.get(row.number)?.updatedAt === row.updatedAt)
      .map((row) => row.kind),
  );
  if (warm && cached) {
    // A selected update may have no recent cards on the first page. In that case
    // the tail is safe to reuse when this page reaches back to the last sync.
    if (!full)
      for (const row of first.cards) {
        if (Date.parse(row.updatedAt) <= cached.verifiedAt) overlaps.add(row.kind);
      }
    for (const card of cachedRows.values()) {
      if (firstSeen.has(card.number)) continue;
      const stream = card.kind === "pr" ? "pulls" : "issues";
      if (!first.next[stream]) continue;
      if (overlaps.has(card.kind)) {
        cards.set(card.number, card);
        reused = true;
      }
    }
    if (first.next.updates) for (const group of cached.updates) groups.set(group.number, group);
  }
  const collected = new Set<string>();
  const publishPage = (partial: boolean) => {
    signal.throwIfAborted();
    const staged = partial && cachedRows.size ? new Map([...cachedRows, ...cards]) : cards;
    if (tracking) groups.set(tracking.number, briefUpdate(tracking));
    const visible = visibleCards([...staged.values()]);
    publish({
      cached: partial && staged.size > cards.size,
      tracking,
      snapshot: {
        cards: visible,
        updates: [...groups.values()].sort((a, b) => b.number - a.number),
        viewer,
        warnings: [...warnings],
      },
    });
    return visible;
  };
  const add = (items: Card[]) => {
    for (const card of items) {
      if (!needed(card)) continue;
      const before = cards.get(card.number);
      if (!before || before.updatedAt <= card.updatedAt) cards.set(card.number, card);
    }
  };

  let page = first;
  let sparsePages = 0;
  let emptyPages = 0;
  for (;;) {
    signal.throwIfAborted();
    if (page.viewer && viewer && !same(viewer, page.viewer))
      throw new Error("GitHub account changed during sync.");
    viewer ??= page.viewer;
    const before = cards.size + groups.size;
    const priorCards = cards.size;
    add(page.cards);
    for (const group of page.updates)
      if (!groups.has(group.number) || page === first) groups.set(group.number, group);
    for (const message of page.warnings) warnings.add(message);
    const next: PageCursors = { ...page.next };
    if (!full) {
      const left = new Set(
        tracking!.members.filter((m) => cards.get(m.number)?.kind !== m.kind).map((m) => m.kind),
      );
      if (!left.has("pr")) delete next.pulls;
      if (!left.has("issue")) delete next.issues;
      sparsePages = cards.size === priorCards ? sparsePages + 1 : 0;
      // Skip walking an unrelated repository for a few old, known card numbers.
      if (sparsePages >= 2 || wanted.size - cards.size <= 3) {
        delete next.pulls;
        delete next.issues;
      }
    } else if (warm && cached && page === first) {
      for (const kind of ["issue", "pr"] as const) {
        const stream = kind === "issue" ? "issues" : "pulls";
        if (next[stream] && overlaps.has(kind)) {
          delete next[stream];
          reused = true;
        }
      }
    }
    if (!Object.keys(next).length) break;
    const token = JSON.stringify(next);
    emptyPages = cards.size + groups.size === before ? emptyPages + 1 : 0;
    if (collected.has(token) || emptyPages >= 4) {
      warnings.add("GitHub repeated a page. Retry to finish loading.");
      break;
    }
    collected.add(token);
    publishPage(true);
    await yieldToPanel(signal);
    signal.throwIfAborted();
    page = await github.list(next, signal);
  }

  if (
    tracking &&
    !warnings.size &&
    tracking.members.some((m) => cards.get(m.number)?.kind !== m.kind)
  ) {
    publishPage(true);
    const { failed, stopped } = await readMembers(
      github,
      tracking,
      [...cards.values()],
      signal,
      (items) => {
        add(items);
        publishPage(true);
      },
    );
    signal.throwIfAborted();
    if (stopped) warnings.add("GitHub couldn’t finish loading this update. Retry when available.");
    else if (failed)
      warnings.add("Couldn’t load " + failed + " update card" + (failed === 1 ? "." : "s."));
  }
  const finalCards = publishPage(false);
  if (!warnings.size && key && viewer && !signal.aborted) {
    const verifiedAt = reused && cached ? cached.verifiedAt : Date.now();
    try {
      await store.put(
        key,
        { cards: finalCards, updates: [...groups.values()], verifiedAt },
        signal,
      );
    } catch {
      /* A disabled or full browser store must not block GitHub. */
    }
  }
}
