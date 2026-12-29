import type { Card, Person, UpdateRef } from "./model.ts";

const database = "t3trello-summaries";
const table = "boards";
export const cacheLifetime = 24 * 60 * 60_000;
export const refreshHistoryAfter = 5 * 60_000;
export const maxBoards = 8;
const maxBytes = 2 * 1024 * 1024;
export type CachedBoard = { cards: Card[]; updates: UpdateRef[]; verifiedAt: number };
export type SummaryStore = {
  get(key: string, signal: AbortSignal): Promise<CachedBoard | undefined>;
  put(key: string, data: CachedBoard, signal: AbortSignal): Promise<void>;
};
type Row = { key: string; saved: number; verifiedAt: number; content: string };

const person = (p: Person): Person => ({
  login: p.login,
  ...(p.avatarUrl && /^https:\/\/avatars\d*\.githubusercontent\.com\//i.test(p.avatarUrl)
    ? { avatarUrl: p.avatarUrl.split(/[?#]/)[0]! }
    : {}),
});

// Detail reads also carry private descriptions, review runs, permissions and linked work.
// Copy a fixed set of fields, including on nested objects, rather than spreading the response.
export function summary(card: Card): Card {
  const common = {
    number: card.number,
    title: card.title,
    url: card.url,
    updatedAt: card.updatedAt,
    labels: card.labels.map(({ name, color }) => ({ name, color })),
    author: card.author ? person(card.author) : null,
  };
  return card.kind === "issue"
    ? {
        ...common,
        kind: "issue",
        state: {
          name: card.state.name,
          category: card.state.category,
          closeReason: card.state.closeReason,
        },
        assignees: card.assignees.map(person),
        commentCount: card.commentCount,
      }
    : {
        ...common,
        kind: "pr",
        state: card.state,
        draft: card.draft,
        base: card.base,
        head: card.head,
        review: card.review,
        checks: card.checks,
        mergeability: card.mergeability,
        requested: card.requested,
      };
}

export const briefUpdate = ({ number, name, archived }: UpdateRef): UpdateRef => ({
  number,
  name,
  archived,
});

export function encode(data: CachedBoard): string | undefined {
  const content = JSON.stringify({
    cards: data.cards.map(summary),
    updates: data.updates.map(briefUpdate),
  });
  if (content.length > maxBytes || new TextEncoder().encode(content).byteLength > maxBytes) return;
  return content;
}

function validString(s: unknown): s is string {
  return typeof s === "string" && !!s;
}
function isCard(value: Card) {
  if (
    !value ||
    !Number.isSafeInteger(value.number) ||
    value.number < 1 ||
    !validString(value.title) ||
    !validString(value.url) ||
    !validString(value.updatedAt) ||
    !Array.isArray(value.labels) ||
    value.labels.some(
      (l) => !validString(l.name) || (l.color != null && typeof l.color !== "string"),
    ) ||
    (value.author && !validString(value.author.login))
  )
    return false;
  if (value.kind === "issue")
    return (
      Array.isArray(value.assignees) &&
      value.assignees.every((p) => validString(p.login)) &&
      validString(value.state?.name) &&
      ["open", "closed"].includes(value.state.category) &&
      Number.isSafeInteger(value.commentCount)
    );
  return (
    value.kind === "pr" &&
    ["open", "closed", "merged"].includes(value.state) &&
    typeof value.draft === "boolean" &&
    typeof value.base === "string" &&
    typeof value.head === "string"
  );
}

export function decode(
  content: string,
  verifiedAt: number,
  now = Date.now(),
): CachedBoard | undefined {
  if (
    !Number.isSafeInteger(verifiedAt) ||
    verifiedAt > now ||
    now - verifiedAt >= cacheLifetime ||
    typeof content !== "string" ||
    content.length > maxBytes
  )
    return;
  try {
    const { cards, updates } = JSON.parse(content) as CachedBoard;
    if (
      !Array.isArray(cards) ||
      !Array.isArray(updates) ||
      !cards.every(isCard) ||
      !updates.every(
        (u) =>
          Number.isSafeInteger(u.number) &&
          u.number > 0 &&
          validString(u.name) &&
          typeof u.archived === "boolean",
      )
    )
      return;
    return { cards: cards.map(summary), updates: updates.map(briefUpdate), verifiedAt };
  } catch {
    return;
  }
}

// Short-lived connections keep no global arrays, transactions or handles alive across panels.
// Storage failure (including private browsing and quota errors) never blocks a live board.
function access(key: string, signal: AbortSignal, write?: Row): Promise<Row | undefined> {
  if (signal.aborted || typeof indexedDB === "undefined") return Promise.resolve(undefined);
  return new Promise<Row | undefined>((resolve) => {
    let db: IDBDatabase | undefined;
    let transaction: IDBTransaction | undefined;
    let result: Row | undefined;
    let finished = false;
    const finish = (value?: Row) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      db?.close();
      resolve(value);
    };
    const cancel = () => {
      try {
        transaction?.abort();
      } catch {
        /* Already settled. */
      }
      finish();
    };
    const timer = setTimeout(cancel, 1500);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const request = indexedDB.open(database, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(table, { keyPath: "key" });
        store.createIndex("saved", "saved");
      };
      request.onblocked = () => finish();
      request.onerror = () => finish();
      request.onsuccess = () => {
        db = request.result;
        if (finished) {
          db.close();
          return;
        }
        db.onversionchange = cancel;
        try {
          transaction = db.transaction(table, "readwrite");
          transaction.onabort = () => finish();
          transaction.oncomplete = () => finish(result);
          const store = transaction.objectStore(table);
          const read = store.get(key);
          read.onsuccess = () => {
            const old = read.result as Row | undefined;
            if (write) {
              if (!old || old.saved <= write.saved) store.put(write);
            } else if (old) {
              if (
                old.key === key &&
                old.verifiedAt <= Date.now() &&
                Date.now() - old.verifiedAt < cacheLifetime
              )
                result = old;
              else store.delete(key);
            }
            // Walk only index keys. A small read never decodes all of the cached histories.
            const entries = store.index("saved").openKeyCursor(null, "prev");
            let count = 0;
            entries.onsuccess = () => {
              const cursor = entries.result;
              if (!cursor) return;
              if (++count > maxBoards || Number(cursor.key) <= Date.now() - cacheLifetime)
                store.delete(cursor.primaryKey);
              cursor.continue();
            };
          };
        } catch {
          cancel();
        }
      };
    } catch {
      cancel();
    }
  });
}

export const localSummaries: SummaryStore = {
  async get(key, signal) {
    if (signal.aborted) return;
    const row = await access(key, signal);
    if (!signal.aborted && row) return decode(row.content, row.verifiedAt);
  },
  async put(key, data, signal) {
    if (signal.aborted) return;
    const content = encode(data);
    if (content === undefined || signal.aborted) return;
    await access(key, signal, { key, content, verifiedAt: data.verifiedAt, saved: Date.now() });
  },
};
