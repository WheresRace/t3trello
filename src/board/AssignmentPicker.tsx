import { useEffect, useState } from "react";
import { Check, UserPlus } from "lucide-react";
import { describeError, readCard } from "./actions.ts";
import { Avatar, KindIcon } from "./Cards";
import { Modal, Warning } from "./Modal";
import {
  isOpenLane,
  laneOf,
  same,
  type Card,
  type Detail,
  type GitHub,
  type Person,
  type Reviewer,
  type ReviewerList,
} from "./model.ts";
import { SearchField } from "./SearchField";
import type { BoardState } from "./useBoard";

type Member = Person & { reviewer?: Reviewer };
type Directory = { card: Detail; people: readonly Member[]; truncated: boolean };

async function load(github: GitHub, shown: Card, signal: AbortSignal): Promise<Directory> {
  const card = await readCard(github, shown, signal);
  signal.throwIfAborted();
  if (card.number !== shown.number || card.url !== shown.url || !isOpenLane(laneOf(card)))
    throw Error("This card changed. Refresh the board and try again.");
  if (card.kind === "issue") {
    if (!card.access.assign) throw Error("Your GitHub account can’t assign this issue.");
    const { people } = await github.candidates(signal);
    return { card, people, truncated: false };
  }
  if (!card.reviewerAccess.allowed)
    throw Error("Your GitHub account can’t request reviews on this pull request.");
  const { candidates, truncated } = await github.reviewers(card.number, undefined, signal);
  return { card, people: candidates.map((reviewer) => ({ ...reviewer, reviewer })), truncated };
}
const key = (member: Member) =>
  member.reviewer ? member.reviewer.kind + ":" + member.reviewer.id : member.login;

export function AssignmentPicker({
  card,
  state,
  github,
}: {
  card: Card;
  state: BoardState;
  github: GitHub;
}) {
  const [data, setData] = useState<Directory>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [member, setMember] = useState<Member>();
  const [matches, setMatches] = useState<{ term: string; list?: ReviewerList; error?: string }>();
  const busy = state.busy !== null;
  const review = card.kind === "pr";
  const term = query.trim().replace(/^@/, "").toLowerCase();
  const search = data?.card.kind === "pr" && data.truncated && data.card.reviewerAccess.search;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void load(github, card, signal).then(
      (directory) => {
        if (!signal.aborted) setData(directory);
      },
      (e) => {
        if (!signal.aborted) setError(describeError(e));
      },
    );
    return () => controller.abort();
  }, [github, card]);

  useEffect(() => {
    if (!term || !search) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void github.reviewers(card.number, term, signal).then(
        (list) => {
          if (!signal.aborted) setMatches({ term, list });
        },
        (e) => {
          if (!signal.aborted) setMatches({ term, error: describeError(e) });
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, term, github, card.number]);

  const extra = matches?.term === term ? matches : undefined;
  const people = new Map(data?.people.map((p) => [key(p), p]));
  for (const reviewer of extra?.list?.candidates ?? []) {
    const row = { ...reviewer, reviewer };
    if (!people.has(key(row))) people.set(key(row), row);
  }
  const viewer = state.viewer;
  const visible = [...people.values()]
    .filter(
      (p) =>
        (!review || p.reviewer?.kind === "team" || !same(p.login, card.author?.login)) &&
        p.login.toLowerCase().includes(term),
    )
    .sort(
      (a, b) =>
        Number(same(b.login, viewer)) - Number(same(a.login, viewer)) ||
        a.login.localeCompare(b.login),
    );
  const loading = (!data && !error) || (search && term && !extra);
  const full = data?.card.kind === "issue" && data.card.assignees.length >= 10;
  const action = review ? "Request review" : "Assign";
  const send = () => {
    if (!member || !data || busy) return;
    if (data.card.kind === "issue") state.addMember(data.card, member.login);
    else if (member.reviewer) state.requestReview(data.card, member.reviewer);
  };
  return (
    <Modal
      title={review ? "Request a review" : "Assign to a teammate"}
      close={state.close}
      busy={busy}
    >
      <div className="tt-assign-title">
        <KindIcon card={card} />
        <strong dir="auto">{card.title}</strong>
      </div>
      <SearchField
        data-initial
        autoComplete="off"
        aria-label={review ? "Find reviewer" : "Find assignee"}
        placeholder={review ? "Search reviewers…" : "Search teammates…"}
        maxLength={100}
        disabled={busy}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setMember(undefined);
        }}
      />
      {data && (
        <div
          className="tt-people-list"
          role="group"
          aria-label={review ? "Reviewers" : "Teammates"}
        >
          {visible.map((person) => {
            const already =
              data.card.kind === "issue"
                ? data.card.assignees.some((p) => same(p.login, person.login))
                : person.reviewer?.isRequested;
            const chosen = !!member && key(member) === key(person);
            return (
              <button
                type="button"
                key={key(person)}
                className="tt-member"
                aria-label={"@" + person.login}
                aria-pressed={chosen}
                disabled={busy || already || full}
                onClick={() => setMember(person)}
              >
                <Avatar person={person} />
                <span>@{person.login}</span>
                {person.reviewer?.kind === "team" ? (
                  <small>Team</small>
                ) : (
                  same(viewer, person.login) && <small>You</small>
                )}
                <span className="tt-grow" />
                {already ? (
                  <small>{review ? "Requested" : "Assigned"}</small>
                ) : (
                  chosen && <Check size={15} />
                )}
              </button>
            );
          })}
          {!loading && !visible.length && (
            <p className="tt-hint">
              {term ? "No matches." : "GitHub returned no available people."}
            </p>
          )}
        </div>
      )}
      {loading && (
        <div className="tt-hint" role="status">
          Loading teammates…
        </div>
      )}
      {data?.truncated && (!term || !search || extra?.list?.truncated) && (
        <p className="tt-hint">
          {search
            ? "Type a more specific name to find more reviewers."
            : "GitHub returned a partial reviewer list."}
        </p>
      )}
      {review && data && (
        <p className="tt-hint">
          {state.sample
            ? "Simulates a review request on the sample board."
            : "GitHub will notify the selected reviewer. The PR author stays the same."}
        </p>
      )}
      {data?.card.kind === "issue" && !!data.card.assignees.length && (
        <p className="tt-hint">
          {full
            ? "This issue has reached GitHub’s ten-assignee limit."
            : "Existing assignees will stay on the card."}
        </p>
      )}
      {(error || extra?.error || state.dialogError) && (
        <Warning>{error || extra?.error || state.dialogError}</Warning>
      )}
      <div className="tt-actions">
        <button className="tt-secondary" disabled={busy} onClick={state.close}>
          Cancel
        </button>
        <button className="tt-primary" disabled={busy || !member || !data || full} onClick={send}>
          <UserPlus size={14} />
          {action}
          {member ? (review ? " from @" : " @") + member.login : ""}
        </button>
      </div>
    </Modal>
  );
}
