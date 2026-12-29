import { Bot, Check, ChevronRight, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { Modal, Warning } from "./Modal";
import { describeError } from "./actions.ts";
import { same, type GitHub, type Repo } from "./model.ts";
import { modelName, sameModel, type Model } from "./plans.ts";
import { topics } from "./review.ts";
import type { BoardState } from "./useBoard";

type Props = { state: BoardState; repo: Repo; github: GitHub; close: () => void };
export function AutoPickup({ state, repo, github, close }: Props) {
  const { assigned, models } = state.queue;
  const [original] = useState(() => assigned.settings());
  const [enabled, setEnabled] = useState(!!original);
  const [goal, setGoal] = useState(original?.goal ?? "");
  const [allowed, setAllowed] = useState<Model[]>(original?.allowed ?? models.slice(0, 1));
  const [limit, setLimit] = useState(original?.limit ?? 3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const primary = allowed[0] ?? models[0];
  const permitted = allowed.length ? allowed : models.slice(0, 1);
  const missing = permitted.some((m) => !models.some((choice) => sameModel(choice, m)));
  const changed = !!original && !same(original.viewer, state.viewer);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (assigned.settings()?.version !== original?.version)
        throw new Error("The settings changed. Reopen Pickup.");
      if (!enabled) assigned.disable();
      else {
        if (!state.viewer || changed) throw new Error("Verify the signed-in GitHub account.");
        await assigned.enable({ viewer: state.viewer, allowed: permitted, limit, goal });
      }
      state.setNotice({
        text: enabled
          ? "Watching new assignments for @" + state.viewer + " in " + repo.name + "."
          : "Assigned Pickup is off for " + repo.name + ".",
      });
      close();
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  };
  const view = async (n: number) => {
    setBusy(true);
    setError("");
    try {
      const card = await github.issue(n);
      close();
      void state.show(card);
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Pickup" close={close} busy={busy}>
      <div className="tt-context">
        <Bot size={16} />
        {repo.name} {state.viewer && " · @" + state.viewer}
        {state.sample && " · Sample"}
      </div>
      <label className="tt-pickup">
        <input
          type="checkbox"
          aria-label="Auto-pick up assigned"
          checked={enabled}
          disabled={busy}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>
          <strong>Auto-pick up assigned</strong>
          <span className="tt-hint">
            Start new issues assigned to you in this project while T3 is open. Existing assignments
            are skipped.
          </span>
        </span>
      </label>
      {enabled && (
        <>
          <label>
            Project goal
            <textarea
              rows={2}
              aria-label="Project goal"
              placeholder="Build the game’s inventory, shop and trading features."
              value={goal}
              maxLength={400}
              onChange={(e) => setGoal(e.target.value)}
              disabled={busy}
            />
            <span className="tt-hint">
              Name the features you want to work on. Unrelated or unclear tasks wait for review.
            </span>
          </label>
          <label>
            Default model
            <select
              aria-label="Default model"
              disabled={busy || !models.length}
              value={models.findIndex((m) => primary && sameModel(m, primary))}
              onChange={(e) => {
                const next = models[Number(e.target.value)];
                if (next)
                  setAllowed([next, ...permitted.slice(1).filter((m) => !sameModel(m, next))]);
              }}
            >
              {(!models.length || missing) && <option value={-1}>Choose a connected model…</option>}
              {models.map((m, i) => (
                <option key={i} value={i}>
                  {m.name} · {m.driver}
                </option>
              ))}
            </select>
          </label>
          <details className="tt-advanced">
            <summary>Allowed models and limits · {limit} per hour</summary>
            <div className="tt-form">
              <p className="tt-hint">
                Cards can request any model you allow here. A different request waits for you. One
                supervised lead starts per issue and coordinates any additional roles.
              </p>
              <div className="tt-wrap">
                {permitted.map((m, i) => (
                  <button
                    type="button"
                    className="tt-chip"
                    key={i}
                    disabled={!i || busy}
                    title={i ? "Remove model" : "Default model"}
                    onClick={() => setAllowed(permitted.filter((p) => p !== m))}
                  >
                    {modelName(m)}
                    {i ? <X size={13} /> : <Check size={13} />}
                  </button>
                ))}
              </div>
              <select
                aria-label="Allow another model"
                value=""
                disabled={busy || permitted.length >= 12}
                onChange={(e) => {
                  const choice = models[Number(e.target.value)];
                  if (e.target.value && choice) setAllowed([...permitted, choice]);
                }}
              >
                <option value="">Allow another model…</option>
                {models.map((m, i) =>
                  permitted.some((p) => sameModel(p, m)) ? null : (
                    <option key={i} value={i}>
                      {m.name} · {m.driver}
                    </option>
                  ),
                )}
              </select>
              <label>
                Maximum automatic starts per hour
                <select
                  disabled={busy}
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value))}
                >
                  {[1, 2, 3, 5, 10].map((n) => (
                    <option value={n} key={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </details>
          <div className="tt-review-note">
            <ShieldCheck size={17} />
            <span>
              Only team-authored issues assigned solely to you qualify. Local checks screen the
              text. The lead is asked to check safety before using tools. Checks can miss risks.
            </span>
          </div>
          <p className="tt-hint">
            {state.sample
              ? "Only simulated chats. Try assigning an issue to yourself in Bubble."
              : "Uses a new worktree, approval-required mode and your model account. Usage may cost money. Check approvals carefully."}
          </p>
          {(!state.viewer || changed) && (
            <Warning>
              {changed
                ? "This rule belongs to @" +
                  original?.viewer +
                  ". Switch accounts or disable it first."
                : "Connect GitHub to use this feature."}
            </Warning>
          )}
          {(!models.length || missing) && (
            <Warning>Check your connected T3 models before enabling Pickup.</Warning>
          )}
        </>
      )}
      {!enabled && original && (
        <p className="tt-hint">
          Turning this off removes the rule and its local activity history. Chats already started
          continue in T3.
        </p>
      )}
      {!!original?.history.length && (
        <div className="tt-activity">
          <strong>Recent assignments</strong>
          {original.history.slice(0, 10).map((item) => (
            <button
              key={item.number}
              className="tt-activity-row"
              disabled={busy}
              onClick={() => void view(item.number)}
            >
              <span>#{item.number}</span>
              <span>
                <strong>
                  {item.state === "held"
                    ? "Held for review"
                    : item.state === "failed"
                      ? "Check thread"
                      : item.state === "starting"
                        ? "Starting"
                        : state.sample
                          ? "Simulated"
                          : "Started"}
                </strong>
                <span className="tt-hint">{item.message}</span>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      )}
      {error && <Warning>{error}</Warning>}
      <div className="tt-actions">
        <button className="tt-secondary" disabled={busy} onClick={close}>
          {enabled || original ? "Cancel" : "Close"}
        </button>
        {(enabled || original) && (
          <button
            className="tt-primary"
            disabled={
              busy ||
              (enabled &&
                (!state.viewer || changed || !topics(goal).length || !models.length || missing))
            }
            onClick={() => void save()}
          >
            {enabled ? (original ? "Save settings" : "Enable Pickup") : "Turn off"}
          </button>
        )}
      </div>
    </Modal>
  );
}
