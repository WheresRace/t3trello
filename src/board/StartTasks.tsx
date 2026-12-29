import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  FolderGit2,
  GitBranch,
  FolderOpen,
  ShieldCheck,
  GitPullRequest,
  MessageSquare,
  MessagesSquare,
  Play,
  X,
} from "lucide-react";
import { describeError } from "./actions.ts";
import { Modal, Warning } from "./Modal";
import { KindIcon } from "./Cards";
import { sameModel, modelName, choiceFor, type Choice } from "./plans.ts";
import { ModelSwitch, Switcher } from "./ModelSwitch";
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
  const [selected, setSelected] = useState<Choice>();
  const [connections, setConnections] = useState<Choice[]>([]);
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
    const reader = new AbortController();
    loadTasks(github, cards, reader.signal).then(
      (items) => {
        if (live) setDetails(items);
      },
      (reason) => {
        if (live) setFailure(describeError(reason));
      },
    );
    return () => {
      live = false;
      reader.abort();
      cancel.current?.abort();
    };
  }, [github, cards]);
  const target = targets.find((p) => p.id === project);
  const models = target?.models ?? [];
  const planned = details?.filter((d) => !!savedPlan(d)) ?? [];
  const first = planned[0] && savedPlan(planned[0])?.steps[0];
  const preferred = first && choiceFor(models, first);
  const model = selected ? choiceFor(models, selected) : (preferred ?? models[0]);
  const routes = usePlans
    ? [
        ...new Map(
          planned
            .flatMap((d) => savedPlan(d)!.steps)
            .map((step) => [JSON.stringify([step.driver, step.model]), step]),
        ).values(),
      ].filter((step) => models.filter((m) => sameModel(m, step)).length > 1)
    : [];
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
        connections,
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
        <div className="tt-form tt-launch">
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
              <div className="tt-picker-row">
                <span className="tt-field-title">Project</span>
                <Switcher
                  label="Project"
                  initial
                  search="Search projects"
                  placeholder="Choose a project"
                  items={targets.map((t) => ({
                    key: t.id,
                    label: t.name,
                    hint: t.id === repo.id ? "This board" : undefined,
                    keywords: t.folder,
                    icon: <FolderGit2 size={16} />,
                  }))}
                  selected={target?.id}
                  pick={(next) => {
                    setProject(next);
                    setSelected(undefined);
                    setConnections([]);
                  }}
                />
                {target && (
                  <span className="tt-directory" title={target.folder}>
                    {target.folder}
                  </span>
                )}
              </div>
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
                  <span className="tt-cbx" aria-hidden="true" />
                  <span>
                    <strong>Use saved model plans</strong>
                    <span className="tt-hint">Turn off to override for this run only.</span>
                  </span>
                </label>
              )}
              {routes.map((step) => (
                <div className="tt-picker-row" key={JSON.stringify([step.driver, step.model])}>
                  <span className="tt-field-title">Connection · {step.model}</span>
                  <ModelSwitch
                    label={"Connection for " + step.model}
                    hideEffort
                    models={models.filter((m) => sameModel(m, step))}
                    value={connections.find((m) => sameModel(m, step)) ?? choiceFor(models, step)}
                    change={(next) =>
                      setConnections((prev) => [...prev.filter((m) => !sameModel(m, next)), next])
                    }
                  />
                </div>
              ))}
              {useModel && (
                <div className="tt-picker-row">
                  <span className="tt-field-title">
                    {many && !split
                      ? "Shared lead model"
                      : usePlans && planned.length
                        ? "Model for remaining cards"
                        : "Model"}
                  </span>
                  <ModelSwitch
                    label="Launch model"
                    models={models}
                    value={model}
                    change={setSelected}
                    placeholder={!models.length ? "No connected models" : "Choose a model"}
                  />
                </div>
              )}
              {split ? (
                <p className="tt-hint">
                  <GitBranch size={13} /> Each chat gets its own Git worktree.
                </p>
              ) : (
                <div className="tt-picker-row">
                  <span className="tt-field-title">Workspace</span>
                  <div className="tt-layout tt-workspaces" role="group" aria-label="Workspace">
                    <button type="button" aria-pressed={worktree} onClick={() => setWorktree(true)}>
                      <GitBranch size={14} /> New worktree
                    </button>
                    <button
                      type="button"
                      aria-pressed={!worktree}
                      onClick={() => setWorktree(false)}
                    >
                      <FolderOpen size={14} /> Current checkout
                    </button>
                  </div>
                  {!worktree && (
                    <span className="tt-hint">Edits files in the selected project directly.</span>
                  )}
                </div>
              )}
              <label className="tt-instructions">
                Extra instructions
                <textarea
                  rows={2}
                  maxLength={4000}
                  placeholder="Add scope, tests or handoff notes…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              {(claims > 0 || mine > 0) && (
                <label className="tt-pickup">
                  <input
                    type="checkbox"
                    checked={claim}
                    onChange={(e) => setClaim(e.target.checked)}
                  />
                  <span className="tt-cbx" aria-hidden="true" />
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
            </>
          )}
          {problem && <Warning>{problem}</Warning>}
          <div className="tt-actions">
            {details && (
              <div className="tt-hint tt-launch-mode">
                <ShieldCheck size={14} />
                {repo.sample
                  ? "Sample only. No AI calls or GitHub writes."
                  : "Approval required · Model usage may incur charges"}
              </div>
            )}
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
        </div>
      )}
    </Modal>
  );
}
