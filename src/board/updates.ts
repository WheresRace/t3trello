import { summary } from "./cache.ts";
import {
  laneOf,
  same,
  updatePrefix,
  updateRef,
  type Card,
  type GitHub,
  type IssueDetail,
  type NewIssue,
  type UpdateRef,
} from "./model.ts";

export type Member = Pick<Card, "kind" | "number">;
export type Update = UpdateRef & { issue: IssueDetail; members: Member[] };

const start = "<!-- t3trello:cards:v1 -->";
const end = "<!-- /t3trello:cards -->";
const heading =
  "Shared update for T3trello. Manage its cards on the board. Keep notes outside the marked list.";

function checkedMembers(members: readonly Member[], tracker?: number) {
  const ids = new Set<number>();
  for (const member of members) {
    const { number } = member;
    if (!Number.isSafeInteger(number) || number <= 0 || ids.has(number) || number === tracker) {
      throw new Error(
        "This update has an invalid or repeated card number. Check its tracking issue.",
      );
    }
    ids.add(number);
  }
  return members;
}

function block(members: readonly Member[]) {
  return [
    start,
    ...members.map(({ kind, number }) => "- " + (kind === "pr" ? "PR" : "Issue") + " #" + number),
    end,
  ].join("\n");
}

export function newUpdate(name: string, existing: UpdateRef[], members: Member[] = []): NewIssue {
  const clean = name.trim();
  if (!clean || clean.length > 72 || /[\u0000-\u001f\u007f]/.test(clean)) {
    throw new Error("Choose an update name between 1 and 72 characters.");
  }
  if (existing.some((entry) => same(entry.name, clean)))
    throw new Error("That update already exists.");
  return {
    title: updatePrefix + clean,
    body: heading + "\n\n" + block(checkedMembers(members)),
    labels: [],
    assignees: [],
  };
}

// Only touch our delimited list. Fail closed on malformed or ambiguous content and keep human notes verbatim.
function bounds(body: string) {
  const first = body.indexOf(start);
  const last = body.indexOf(end);
  if (
    first < 0 ||
    last <= first ||
    first !== body.lastIndexOf(start) ||
    last !== body.lastIndexOf(end)
  )
    throw new Error(
      "The tracking issue’s card markers are missing or repeated. Check the issue on GitHub.",
    );
  return { first, last };
}

export function parseUpdate(issue: IssueDetail): Update {
  const ref = updateRef(issue);
  if (!ref) throw new Error("This issue is no longer a T3trello update. Select another update.");
  const { first, last } = bounds(issue.body);
  const lines = issue.body
    .slice(first + start.length, last)
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const members = lines.map((line): Member => {
    const match = /^- (Issue|PR) #([1-9]\d*)$/.exec(line.trim());
    if (!match)
      throw new Error(
        "Unexpected text in the card list. Move notes outside the tracking issue’s markers.",
      );
    return { kind: match[1] === "PR" ? "pr" : "issue", number: Number(match[2]) };
  });
  checkedMembers(members, issue.number);
  return { ...ref, issue, members };
}

export function editable(update: Update) {
  return !update.archived && update.issue.access.edit;
}

export async function saveMembers(github: GitHub, shown: Update, members: Member[]) {
  checkedMembers(members, shown.number);
  const current = parseUpdate(await github.issue(shown.number));
  if (
    shown.issue.url !== current.issue.url ||
    shown.name !== current.name ||
    block(shown.members) !== block(current.members)
  ) {
    throw new Error("A teammate changed this update. Refresh it before editing the card list.");
  }
  if (!editable(current))
    throw new Error("Editing this update requires permission to edit its open tracking issue.");
  const original = current.issue.body;
  const { first, last } = bounds(original);
  const body = original.slice(0, first) + block(members) + original.slice(last + end.length);
  if (body.length > 65536)
    throw new Error("This update is full. Create another update for new cards.");
  if (body === original) return current;
  await github.update(current.number, { body });
  const saved = parseUpdate(await github.issue(current.number));
  if (block(saved.members) !== block(members))
    throw new Error("GitHub didn’t confirm the card list. Refresh the update.");
  return saved;
}

export function cardsInUpdate(cards: Card[], update: Update) {
  const refs = new Map(update.members.map((member) => [member.number, member.kind]));
  return cards.filter((card) => refs.get(card.number) === card.kind);
}

export function progress(cards: Card[]) {
  const done = cards.filter((card) => laneOf(card) === "done").length;
  const closed = cards.filter((card) => laneOf(card) === "closed").length;
  return { done, closed, total: cards.length - closed };
}

// The board uses list pages first. Resolve sparse or unindexed references with at most
// three concurrent reads, publishing completed chunks instead of retaining details.
export async function readMembers(
  github: GitHub,
  update: Update,
  loaded: Card[],
  signal: AbortSignal,
  onBatch: (cards: Card[]) => void = () => {},
) {
  const known = new Map(loaded.map((card) => [card.number, card.kind]));
  const missing = update.members.filter((member) => known.get(member.number) !== member.kind);
  let failed = 0;
  let stopped = false;
  for (let start = 0; start < missing.length && !signal.aborted && !stopped; start += 12) {
    const batch = missing.slice(start, start + 12);
    const extra: Card[] = [];
    async function worker() {
      while (!signal.aborted && !stopped) {
        const member = batch.shift();
        if (!member) return;
        try {
          const card =
            member.kind === "issue"
              ? await github.issue(member.number, signal)
              : await github.pull(member.number, signal);
          if (signal.aborted) return;
          if (card.number !== member.number || card.kind !== member.kind || updateRef(card))
            failed++;
          else extra.push(summary(card));
        } catch (error) {
          if (signal.aborted) return;
          failed++;
          if (
            /rate limit|too many requests|unauthorized|forbidden|network|offline|timed? ?out|authentication/i.test(
              String(error),
            )
          )
            stopped = true;
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (signal.aborted) break;
    if (extra.length) onBatch(extra);
    // Don't hammer an unreachable repository or a tracker full of deleted references.
    if (!extra.length && batch.length === 0 && failed >= 12) stopped = true;
  }
  return { failed, stopped };
}
