import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  FolderGit2,
  GitPullRequest,
  MessageSquare,
  MessagesSquare,
  Play,
  X,
} from "lucide-react";
import { describeError } from "./actions.ts";
import { Modal, Warning } from "./Modal";
import { KindIcon } from "./Cards";
import { sameModel, modelName } from "./plans.ts";
import type { Card, Detail, GitHub, Repo } from "./model.ts";
import type { Job, Target } from "./pickup.ts";
import {
  claimable,
  launchJobs,
  loadTasks,
  makeJobs,
  savedPlan,
  mineToStart,
  type Outcome,
} from "./tasks.ts";
import type { BoardState } from "./useBoard";

type Props = {
  state: BoardState;
  github: GitHub;
  repo: Repo;
  targets: Target[];
  cards: Card[];
  close: (finished: boolean) => void;
};
export function StartTasks({ state, github, repo, targets, cards, close }: Props) {
  const [project, setProject] = useState(repo.id);
  const [selected, setSelected] = useState("");
  const [separate, setSeparate] = useState(cards.length > 1);
  const [usePlans, setUsePlans] = useState(true);
  const [worktree, setWorktree] = useState(true);
  const [claim, setClaim] = useState(true);
  const [note, setNote] = useState("");
  const [details, setDetails] = useState<Detail[]>();
  const [failure, setFailure] = useState("");
  const [results, setResults] = useState<Outcome[]>();
  const [running, setRunning] = useState(false);
  const [count, setCount] = useState(0);
  const cancel = useRef<AbortController | null>(null);
  useEffect(() => {
    let live = true;
    loadTasks(github, cards).then(
      (items) => {
        if (live) setDetails(items);
      },
      (reason) => {
        if (live) setFailure(describeError(reason));
      },
    );
    return () => {
      live = false;
    };
  }, [github, cards]);
  const target = targets.find((p) => p.id === project);
  const models = target?.models ?? [];
  const planned = details?.filter((d) => !!savedPlan(d)) ?? [];
  const first = planned[0] && savedPlan(planned[0])?.steps[0];
  const preferred = models.find((m) => first && sameModel(first, m));
  const key = (m: (typeof models)[number]) => JSON.stringify([m.driver, m.model]);
  const model = selected ? models.find((m) => key(m) === selected) : (preferred ?? models[0]);
  const ready = details ?? [];
  const many = ready.length > 1;
  const split = separate && many;
  const claims = ready.filter(claimable).length;
  const mine = ready.filter(mineToStart).length;
  const pending = ready.find(
    (card) =>
      card.kind === "issue" &&
      ["waiting", "starting"].includes(state.queue.status(card.number) ?? ""),
  );
  const useModel = !usePlans || planned.length < ready.length || (many && !separate);
  let jobs: Job[] = [];
  let problem = failure;
  if (details && !failure) {
    try {
      if (!target) throw new Error("Choose a T3 project in this environment.");
      if (pending)
        throw new Error(
          "Pickup is active for #" +
            pending.number +
            ". Check it or remove this card from the selection.",
        );
      jobs = makeJobs(repo.name, target, details, {
        claim,
        separate: split,
        worktree,
        usePlans,
        model,
        note,
      });
    } catch (error) {
      problem = describeError(error);
    }
  }
  const title = cards.length > 1 ? "Start tasks" : "Start task";
  const done = results?.filter((result) => result.receipt).length ?? 0;
  const submit = async () => {
    if (!target || !jobs.length || problem || cancel.current || results) return;
    const controller = new AbortController();
    cancel.current = controller;
    setCount(jobs.length);
    setRunning(true);
    setResults([]);
    try {
      await launchJobs(github, state.queue, target, jobs, claim, setResults, controller.signal);
    } finally {
      setRunning(false);
      state.afterLaunch();
    }
  };
  const dismiss = () => {
    if (!running) close(!!results);
  };
  return (
    <Modal
      title={results ? (running ? "Starting chats" : "Task results") : title}
      close={dismiss}
      busy={running}
    >
      {results ? (
        <div className="tt-form">
          <div className="tt-summary">
            <strong>
              {done}/{count} {repo.sample ? "simulated" : "started"} in {target?.name ?? "T3"}
            </strong>
            {!running && results.length < count && (
              <p>{count - results.length} canceled before launch.</p>
            )}
          </div>
          {results.map(({ job, receipt, error }, i) => (
            <div key={i} className="tt-step">
              <strong>{job.title}</strong>
              {error ? (
                <Warning>{error}</Warning>
              ) : (
                <div className="tt-context">
                  <Check size={14} />
                  {repo.sample ? "Simulated" : "Started"} · {modelName(job.plan.steps[0]!)}
                </div>
              )}
              {receipt && !receipt.linked && <p>Some GitHub links need to be added in the chat.</p>}
              {receipt?.open && (
                <div className="tt-wrap">
                  <button
                    className="tt-secondary"
                    disabled={running}
                    onClick={() => {
                      dismiss();
                      receipt.open?.();
                    }}
                  >
                    Open chat <ArrowUpRight size={14} />
                  </button>
                </div>
              )}
            </div>
          ))}
          {results.some((r) => r.error) && (
            <p className="tt-hint">
              Check GitHub assignments and T3 threads before restarting a failed card. Other chats
              are unaffected.
            </p>
          )}
          <div className="tt-actions">
            {running ? (
              count > results.length + 1 && (
                <button className="tt-secondary" onClick={() => cancel.current?.abort()}>
                  Cancel remaining
                </button>
              )
            ) : (
              <button className="tt-primary" onClick={dismiss}>
                Done
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {!details && !failure && (
            <p className="tt-context">
              Checking {cards.length === 1 ? "this card" : cards.length + " cards"}…
            </p>
          )}
          {details && (
            <>
              <div className="tt-task-list">
                {details.map((card) => (
                  <div className="tt-task" key={card.number}>
                    <KindIcon card={card} />
                    <div>
                      <strong>{card.title}</strong>
                      <div className="tt-hint">
                        {card.kind === "pr"
                          ? "Review · " + card.head
                          : card.assignees.length
                            ? card.assignees.map((a) => "@" + a.login).join(", ")
                            : "Unclaimed"}
                        {usePlans && savedPlan(card)
                          ? " · " + modelName(savedPlan(card)!.steps[0]!)
                          : ""}
                      </div>
                    </div>
                    {many && (
                      <button
                        className="tt-icon"
                        title="Remove from launch"
                        aria-label={"Remove #" + card.number + " from launch"}
                        onClick={() => setDetails(details.filter((c) => c.number !== card.number))}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <label>
                <span>
                  <FolderGit2 size={14} /> Project
                </span>
                <select
                  data-initial
                  aria-label="Project"
                  value={project}
                  onChange={(e) => {
                    setProject(e.target.value);
                    setSelected("");
                  }}
                >
                  {!target && <option value="">Choose a project…</option>}
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.id === repo.id ? " · Board project" : ""}
                    </option>
                  ))}
                </select>
                {target && <span className="tt-hint">{target.folder}</span>}
              </label>
              {project !== repo.id && (
                <div className="tt-hint tt-redirect">
                  <CircleAlert size={13} /> Card descriptions from {repo.name} will be sent to{" "}
                  {target?.name}. Claims still update the source board.
                </div>
              )}
              {many && (
                <div className="tt-layout" role="group" aria-label="Chat layout">
                  <button type="button" aria-pressed={!separate} onClick={() => setSeparate(false)}>
                    <MessageSquare size={15} />
                    One chat
                  </button>
                  <button type="button" aria-pressed={separate} onClick={() => setSeparate(true)}>
                    <MessagesSquare size={15} />
                    Chat per card
                  </button>
                </div>
              )}
              {planned.length > 0 && (
                <label className="tt-pickup">
                  <input
                    type="checkbox"
                    checked={usePlans}
                    onChange={(e) => setUsePlans(e.target.checked)}
                  />
                  <span>
                    <strong>Use saved model plans</strong>
                    <span className="tt-hint">Turn off to override for this run only.</span>
                  </span>
                </label>
              )}
              {useModel && (
                <label>
                  {many && !split
                    ? "Shared lead model"
                    : usePlans && planned.length
                      ? "Model for cards without a plan"
                      : "Model"}
                  <select
                    aria-label="Launch model"
                    value={model ? key(model) : ""}
                    onChange={(e) => setSelected(e.target.value)}
                  >
                    {!model && <option value="">Choose a connected model…</option>}
                    {models.map((m) => (
                      <option key={key(m)} value={key(m)}>
                        {m.name} · {modelName(m)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Extra instructions
                <textarea
                  rows={2}
                  maxLength={4000}
                  placeholder="Scope, tests or how to coordinate…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              {split ? (
                <p className="tt-hint">
                  Each chat uses a separate Git worktree. They can run at the same time.
                </p>
              ) : (
                <label>
                  Workspace
                  <select
                    value={worktree ? "isolated" : "current"}
                    onChange={(e) => setWorktree(e.target.value === "isolated")}
                  >
                    <option value="isolated">New Git worktree</option>
                    <option value="current">Project checkout · edits current files</option>
                  </select>
                </label>
              )}
              {(claims > 0 || mine > 0) && (
                <label className="tt-pickup">
                  <input
                    type="checkbox"
                    checked={claim}
                    onChange={(e) => setClaim(e.target.checked)}
                  />
                  <span>
                    <strong>
                      {claims > 0
                        ? "Claim " +
                          claims +
                          " unassigned issue" +
                          (claims === 1 ? "" : "s") +
                          (state.viewer ? " as @" + state.viewer : "")
                        : "Move my work to In progress"}
                    </strong>
                    <span className="tt-hint">
                      {mine > 0 ? mine + " of your To do cards will move to In progress. " : ""}
                      Existing assignments stay in place.
                    </span>
                  </span>
                </label>
              )}
              {details.some((c) => c.kind === "pr") && (
                <p className="tt-hint">
                  <GitPullRequest size={13} /> Pull requests start as review tasks.
                </p>
              )}
              {jobs.length > 0 && (
                <details className="tt-reviewed">
                  <summary>
                    Review {jobs.length === 1 ? "prompt" : jobs.length + " prompts"}
                  </summary>
                  {jobs.map((job) => (
                    <pre key={job.title}>{job.text}</pre>
                  ))}
                </details>
              )}
              <div className="tt-hint">
                {repo.sample
                  ? "Sample only. No AI calls or GitHub writes."
                  : "Starts in approval-required mode. Model usage may cost money."}
              </div>
            </>
          )}
          {problem && <Warning>{problem}</Warning>}
          <div className="tt-actions">
            <button className="tt-secondary" onClick={dismiss}>
              Cancel
            </button>
            <button
              className="tt-primary"
              disabled={!jobs.length || !!problem}
              onClick={() => void submit()}
            >
              <Play size={13} />
              {repo.sample ? "Simulate " : "Start "}
              {jobs.length || 1} {jobs.length > 1 ? "chats" : "chat"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
