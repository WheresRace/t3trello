import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  LoaderCircle,
  Play,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { describeError, moveBlocker } from "./actions.ts";
import { Avatars, ClosedStatus, KindIcon, PullStatus, Tag } from "./Cards";
import {
  isStatus,
  isOpenLane,
  issueDestination,
  laneOf,
  lanes,
  laneTitle,
  validMove,
  same,
  type Detail,
  type GitHub,
  type Lane,
  type Method,
  type PullDetail,
  type Repo,
} from "./model.ts";
import type { BoardState } from "./useBoard";
import { Modal, Warning } from "./Modal";
import { UpdatePicker, UpdateMembers } from "./UpdatePicker";
import { PlanEditor, IssuePlan } from "./ModelPlan";
import { blankPlan, readPlan } from "./plans.ts";

type Props = {
  launch: (cards: Detail[]) => void;
  state: BoardState;
  github: GitHub;
  repo: Repo;
  renderBody?: ((text: string) => ReactNode) | undefined;
};

function NewCard({ github, state, repo }: Props) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [who, setWho] = useState("");
  const [plan, setPlan] = useState(blankPlan);
  const [pickup, setPickup] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [choices, setChoices] = useState<Awaited<ReturnType<GitHub["candidates"]>>>();
  const [error, setError] = useState("");
  const busy = state.busy !== null;
  useEffect(() => {
    let live = true;
    void github.candidates().then(
      (result) => {
        if (live) setChoices(result);
      },
      (reason) => {
        if (live) setError(describeError(reason));
      },
    );
    return () => {
      live = false;
    };
  }, [github]);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (title.trim() && !busy)
      state.create(
        { title: title.trim(), body, labels, assignees: who ? [who] : [] },
        plan,
        pickup,
      );
  }
  return (
    <Modal title="New card" busy={busy} close={state.close}>
      <form className="tt-form" onSubmit={submit}>
        <div className="tt-context">
          {repo.sample ? "Sample issue" : "GitHub issue"} in <strong>{repo.name}</strong>
          {state.update && <span> · {state.update.name}</span>}
        </div>
        <label>
          Title
          <input
            data-initial
            required
            maxLength={256}
            placeholder="What needs to happen?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          Description
          <textarea
            rows={4}
            maxLength={65536}
            placeholder="Add context or a checklist…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={busy}
          />
        </label>
        <div className="tt-fields">
          <label>
            Assignee
            <select
              value={who}
              onChange={(event) => setWho(event.target.value)}
              disabled={busy || pickup}
            >
              <option value="">Unclaimed</option>
              {(choices?.people ?? []).map((p) => (
                <option key={p.login} value={p.login}>
                  @{p.login}
                  {same(p.login, state.viewer) ? " (you)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Labels
            <select
              value=""
              disabled={!choices || busy || labels.length >= 50}
              onChange={(event) => {
                if (event.target.value) setLabels([...labels, event.target.value]);
              }}
            >
              <option value="">
                {choices ? "Add label…" : error ? "Unavailable" : "Loading…"}
              </option>
              {choices?.labels
                .filter((l) => !isStatus(l) && !labels.includes(l.name))
                .map((l) => (
                  <option key={l.name} value={l.name}>
                    {l.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {labels.length > 0 && (
          <div className="tt-wrap">
            {labels.map((name) => (
              <button
                type="button"
                className="tt-chip"
                key={name}
                disabled={busy}
                onClick={() => setLabels(labels.filter((l) => l !== name))}
              >
                {name}
                <X size={12} />
              </button>
            ))}
          </div>
        )}
        {error && <div className="tt-hint">Couldn’t load labels and team members. {error}</div>}
        <PlanEditor
          state={state}
          plan={plan}
          setPlan={setPlan}
          pickup={pickup}
          setPickup={setPickup}
          blocked={who ? "Leave this card unclaimed to enable Pickup." : null}
        />
        {state.dialogError && <Warning>{state.dialogError}</Warning>}
        <div className="tt-actions">
          <button className="tt-secondary" type="button" disabled={busy} onClick={state.close}>
            Cancel
          </button>
          <button className="tt-primary" type="submit" disabled={busy || !title.trim()}>
            {pickup
              ? repo.sample
                ? "Add & simulate Pickup"
                : "Create & start Pickup"
              : repo.sample
                ? "Add card"
                : "Create GitHub issue"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PullInfo({ card }: { card: PullDetail }) {
  return (
    <div className="tt-pr-info">
      <div className="tt-flow">
        <code>{card.head}</code>
        <ArrowRight size={14} />
        <code>{card.base}</code>
      </div>
      <dl>
        <dt>Commit</dt>
        <dd>
          <code>{card.sha?.slice(0, 8) ?? "Unavailable"}</code>
        </dd>
        <dt>Review</dt>
        <dd>
          {card.review
            ? {
                approved: "Approved",
                "changes-requested": "Changes requested",
                "review-required": "Required",
              }[card.review]
            : "No decision"}
        </dd>
        <dt>Checks</dt>
        <dd>
          {card.checksIncomplete
            ? "Incomplete"
            : card.checks === "failing"
              ? "Failed"
              : card.checks === "pending"
                ? "Running"
                : card.checks === "passing"
                  ? "Passing"
                  : "None reported"}
        </dd>
      </dl>
      {card.runs.length > 0 && (
        <details>
          <summary>
            {card.runs.length} check{card.runs.length === 1 ? "" : "s"}
          </summary>
          {card.runs.map((check, i) => (
            <div className="tt-run" key={i}>
              <span>{check.name}</span>
              <span>{check.status}</span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function confirmation(card: Detail, to: Lane, sample: boolean) {
  if (card.kind === "issue") {
    if (to === "closed") {
      const reason = issueDestination(card.states, to)?.name ?? "Not planned";
      return {
        title: "Close unfinished issue?",
        button: "Close as " + reason,
        note:
          "This records the issue as “" +
          reason +
          "”. It stays in Closed and linked pull requests stay open.",
      };
    }
    if (to === "done")
      return {
        title: "Complete issue?",
        button: sample ? "Complete issue" : "Close issue as completed",
        note: "This closes the issue as completed. Linked pull requests stay open.",
      };
    return {
      title: "Reopen issue?",
      button: "Reopen issue",
      note: "This returns the issue to " + laneTitle(to) + ".",
    };
  }
  if (to === "closed")
    return {
      title: "Close pull request?",
      button: "Close without merging",
      note:
        "The changes won’t be merged into " +
        card.base +
        ". This action leaves the branch and linked issues in place.",
    };
  if (card.state === "closed")
    return {
      title: "Reopen pull request?",
      button: "Reopen pull request",
      note: "This returns the pull request to " + laneTitle(to) + " and keeps its draft status.",
    };
  if (to === "done")
    return {
      title: "Review merge",
      button: sample ? "Simulate merge" : "Merge pull request",
      note: "Merges this commit into " + card.base + ". Linked issues may close automatically.",
    };
  return to === "review"
    ? {
        title: "Ready for review?",
        button: "Mark ready for review",
        note: "This makes the draft ready for review.",
      }
    : {
        title: "Convert to draft?",
        button: "Convert to draft",
        note: "This returns the pull request to draft status.",
      };
}

function Confirm({ card, to, state, repo, github }: Props & { card: Detail; to: Lane }) {
  const [method, setMethod] = useState<Method | undefined>(
    card.kind === "pr" ? card.methods[0] : undefined,
  );
  const busy = state.busy !== null;
  const pr = card.kind === "pr" ? card : null;
  const merge = pr && to === "done";
  const blocker = moveBlocker(card, to);
  const { title, button, note } = confirmation(card, to, !!repo.sample);
  return (
    <Modal title={title} busy={busy} close={state.close} back={() => state.back(card)}>
      <div className="tt-context">
        {repo.name} · #{card.number}
      </div>
      <h3>{card.title}</h3>
      {pr && <PullInfo card={pr} />}
      {merge && !blocker && (
        <label>
          Merge method
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as Method)}
            disabled={busy}
          >
            {pr.methods.map((m) => (
              <option key={m} value={m}>
                {
                  {
                    merge: "Create a merge commit",
                    squash: "Squash and merge",
                    rebase: "Rebase and merge",
                  }[m]
                }
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="tt-hint">
        {note} {repo.sample ? "Only the sample board will change." : "This updates GitHub."}
      </p>
      {(blocker || state.dialogError) && <Warning>{state.dialogError ?? blocker}</Warning>}
      <div className="tt-actions">
        {!repo.sample && (
          <button
            type="button"
            className="tt-secondary"
            disabled={busy}
            onClick={() => {
              state.close();
              github.open(card);
            }}
          >
            Open in T3 <ExternalLink size={13} />
          </button>
        )}
        <button type="button" className="tt-secondary" disabled={busy} onClick={state.close}>
          Cancel
        </button>
        {blocker || state.dialogError ? (
          <button type="button" className="tt-primary" onClick={() => void state.show(card, to)}>
            Recheck
          </button>
        ) : (
          <button
            type="button"
            className="tt-primary"
            data-action={to === "closed" ? "close" : undefined}
            disabled={busy}
            onClick={() => state.confirm(card, to, method)}
          >
            {merge ? <GitMerge size={14} /> : <Check size={14} />}
            {button}
          </button>
        )}
      </div>
    </Modal>
  );
}

function AssignMember({
  issue,
  state,
  github,
}: Pick<Props, "state" | "github"> & { issue: Extract<Detail, { kind: "issue" }> }) {
  const [choices, setChoices] = useState<Awaited<ReturnType<GitHub["candidates"]>>>();
  const [error, setError] = useState("");
  const [member, setMember] = useState("");
  const busy = state.busy !== null;
  useEffect(() => {
    let active = true;
    void github.candidates().then(
      (value) => {
        if (active) setChoices(value);
      },
      (reason) => {
        if (active) setError(describeError(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [github]);
  const options = choices?.people.filter(
    (candidate) => !issue.assignees.some((p) => same(p.login, candidate.login)),
  );
  if (error) return <Warning>{error}</Warning>;
  return (
    <div className="tt-assign-picker">
      <select
        aria-label="Choose assignee"
        value={member}
        disabled={!options?.length || busy}
        onChange={(e) => setMember(e.target.value)}
      >
        <option value="">
          {!options
            ? "Loading teammates…"
            : options.length
              ? "Choose a teammate…"
              : "No more assignees"}
        </option>
        {options?.map((p) => (
          <option key={p.login} value={p.login}>
            @{p.login}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="tt-primary"
        disabled={!member || busy}
        onClick={() => state.addMember(issue, member)}
      >
        Assign
      </button>
    </div>
  );
}

function CardDetail({ card, state, github, repo, renderBody, launch }: Props & { card: Detail }) {
  const [adding, setAdding] = useState(false);
  const description = card.kind === "issue" ? readPlan(card.body).description : card.body;
  const busy = state.busy !== null;
  const lane = laneOf(card);
  const people = card.kind === "pr" ? (card.author ? [card.author] : []) : card.assignees;
  const mine = card.kind === "issue" && people.some((p) => same(p.login, card.viewer));
  const labels = card.labels.filter((l) => !isStatus(l));
  const available = lanes.filter(({ id }) => {
    if (!validMove(card, id)) return false;
    if (card.kind === "issue")
      return card.access.move || (card.access.label && isOpenLane(lane) && isOpenLane(id));
    return true;
  });
  return (
    <Modal title={card.kind === "pr" ? "Pull request" : "Issue"} close={state.close} busy={busy}>
      <div className="tt-context">
        <KindIcon card={card} /> <span>{repo.name}</span>
        <span>·</span>
        {laneTitle(lane)}
      </div>
      <h3 dir="auto">{card.title}</h3>
      {(labels.length > 0 || card.kind === "pr" || lane === "closed") && (
        <div className="tt-wrap">
          {labels.map((label) => (
            <Tag key={label.name} label={label} />
          ))}
          {lane === "closed" ? (
            <ClosedStatus card={card} />
          ) : (
            card.kind === "pr" && <PullStatus card={card} />
          )}
        </div>
      )}
      <div className="tt-assigned">
        {people.length ? (
          <>
            <Avatars people={people} />
            <span>
              {card.kind === "pr" ? "By " : ""}
              {people.map((p) => "@" + p.login).join(", ")}
            </span>
          </>
        ) : (
          <span>{isOpenLane(lane) ? "Unclaimed" : "Unassigned"}</span>
        )}
        {card.kind === "issue" && isOpenLane(lane) && card.access.assign && (
          <>
            <span className="tt-grow" />
            {(mine || !people.length) && (
              <button
                type="button"
                className="tt-secondary"
                disabled={busy}
                onClick={() => state.assign(card, mine)}
              >
                {mine ? <UserMinus size={14} /> : <UserPlus size={14} />}
                {mine ? "Release" : "Claim"}
              </button>
            )}
            {people.length < 10 && (
              <button
                type="button"
                className="tt-secondary"
                disabled={busy}
                aria-expanded={adding}
                onClick={() => setAdding(!adding)}
              >
                {adding ? "Cancel" : "Add assignee"}
              </button>
            )}
          </>
        )}
      </div>
      {card.kind === "issue" && adding && (
        <AssignMember issue={card} state={state} github={github} />
      )}
      {card.kind === "issue" && !card.access.assign && isOpenLane(lane) && (
        <p className="tt-hint">Your GitHub account can’t change assignees on this issue.</p>
      )}
      {description && (
        <div className={renderBody ? "tt-body tt-native" : "tt-body"} dir="auto">
          {renderBody ? renderBody(description) : description}
        </div>
      )}
      {card.kind === "issue" && <IssuePlan card={card} state={state} />}
      {card.kind === "pr" && <PullInfo card={card} />}
      {card.kind === "issue" && card.linked.length > 0 && (
        <div className="tt-linked">
          <strong>Linked pull requests</strong>
          {card.linked.map((link) => {
            const target = state.cards.find(
              (c) =>
                c.kind === "pr" && c.number === link.number && same(repo.name, link.repository),
            );
            const text = (
              <>
                <GitPullRequest size={14} />
                <span>
                  {link.repository} #{link.number} · {link.title}
                </span>
              </>
            );
            return target ? (
              <button
                type="button"
                key={link.url}
                disabled={busy}
                onClick={() => void state.show(target)}
              >
                {text}
              </button>
            ) : (
              <div key={link.url}>{text}</div>
            );
          })}
        </div>
      )}
      {available.length > 0 && (
        <div className="tt-moves">
          <strong>{isOpenLane(lane) ? "Move to" : "Reopen in"}</strong>
          <div className="tt-wrap">
            {available.map(({ id, title }) => (
              <button
                type="button"
                className="tt-secondary"
                data-lane={id}
                key={id}
                disabled={busy}
                onClick={() => state.move(card, id)}
              >
                <span className="tt-dot" />
                {title}
              </button>
            ))}
          </div>
        </div>
      )}
      {state.dialogError && <Warning>{state.dialogError}</Warning>}
      {(!repo.sample || isOpenLane(lane)) && (
        <div className="tt-actions">
          {state.dialogError && (
            <button type="button" className="tt-secondary" onClick={() => void state.show(card)}>
              Refresh
            </button>
          )}
          {!repo.sample && (
            <button
              type="button"
              className="tt-secondary"
              disabled={busy}
              onClick={() => {
                state.close();
                github.open(card);
              }}
            >
              Open {card.kind === "issue" ? "issue" : "pull request"} in T3{" "}
              <ExternalLink size={13} />
            </button>
          )}
          {isOpenLane(lane) && (
            <button
              type="button"
              className="tt-primary"
              disabled={busy}
              onClick={() => {
                state.close();
                launch([card]);
              }}
            >
              <Play size={13} />
              Start task
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

export function BoardDialog(props: Props) {
  const { state, github, repo } = props;
  const { view } = state;
  if (!view) return null;
  if (view.kind === "new") return <NewCard {...props} />;
  if (view.kind === "updates") return <UpdatePicker state={state} repo={repo} />;
  if (view.kind === "members")
    return <UpdateMembers state={state} github={github} repo={repo} update={view.update} />;
  if (view.kind === "loading")
    return (
      <Modal title={"Card #" + view.card.number} close={state.close} busy={false}>
        {state.dialogError ? (
          <>
            <Warning>{state.dialogError}</Warning>
            <div className="tt-actions">
              {!repo.sample && (
                <button
                  type="button"
                  className="tt-secondary"
                  onClick={() => {
                    state.close();
                    github.open(view.card);
                  }}
                >
                  Open in T3
                </button>
              )}
              <button
                type="button"
                className="tt-primary"
                onClick={() => void state.show(view.card)}
              >
                Try again
              </button>
            </div>
          </>
        ) : (
          <div className="tt-context" role="status">
            <LoaderCircle className="tt-spin" size={15} />
            Reading the latest status…
          </div>
        )}
      </Modal>
    );
  if (view.destination) return <Confirm {...props} card={view.card} to={view.destination} />;
  return <CardDetail {...props} card={view.card} />;
}
