import { useState } from "react";
import { Bot, Check, ChevronUp, Copy, Plus, X } from "lucide-react";
import { describeError } from "./actions.ts";
import { Warning } from "./Modal";
import { ModelSwitch } from "./ModelSwitch";
import { issueLane, type IssueDetail } from "./model.ts";
import { pickupBlocker, pickupMessage } from "./pickup.ts";
import {
  checkedPlan,
  choiceFor,
  maxModels,
  modelName,
  readPlan,
  sameModel,
  routeOf,
  workPrompt,
  type Plan,
  type Choice,
  type Step,
} from "./plans.ts";
import type { BoardState } from "./useBoard";

function newStep(length: number, model: Choice | undefined): Step {
  return {
    ...(model ? routeOf(model) : { driver: "", model: "" }),
    role: ["Implement", "Review", "Test"][length] ?? "Contribute",
    instructions: "",
  };
}
function validation(state: BoardState, plan: Plan) {
  try {
    state.queue.validate(checkedPlan(plan, true));
    return "";
  } catch (error) {
    return describeError(error);
  }
}

type EditorProps = {
  state: BoardState;
  plan: Plan;
  setPlan: (value: Plan) => void;
  pickup: boolean;
  setPickup: (value: boolean) => void;
  blocked: string | null;
  readOnly?: boolean;
  existing?: IssueDetail;
};
export function PlanEditor({
  state,
  plan,
  setPlan,
  pickup,
  setPickup,
  blocked,
  readOnly,
  existing,
}: EditorProps) {
  const { models } = state.queue;
  const { steps } = plan;
  const busy = state.busy !== null;
  const disabled = busy || readOnly;
  const add = () => setPlan({ ...plan, steps: [...steps, newStep(steps.length, models[0])] });
  const change = (i: number, fields: Partial<Step>) =>
    setPlan({ ...plan, steps: steps.map((s, j) => (i === j ? { ...s, ...fields } : s)) });
  const problem =
    blocked ||
    (!models.length ? "Connect a model provider in this T3 environment to use Pickup." : null);
  const warning = pickup && (problem || validation(state, plan));
  return (
    <div className="tt-plan">
      <div className="tt-plan-head">
        <Bot size={16} />
        <strong>Model plan</strong>
        <span className="tt-grow" />
        {!readOnly && steps.length < maxModels && (
          <button type="button" className="tt-secondary" onClick={add} disabled={busy}>
            <Plus size={13} />
            Add model
          </button>
        )}
      </div>
      {steps.length > 1 && (
        <label>
          Coordination
          <select
            disabled={disabled}
            value={plan.mode}
            onChange={(e) => setPlan({ ...plan, mode: e.target.value as Plan["mode"] })}
          >
            <option value="sequential">In order · hand off after each step</option>
            <option value="parallel">In parallel · combine the results</option>
          </select>
        </label>
      )}
      {steps.map((step, i) => {
        const index = models.findIndex((m) => sameModel(m, step));
        const n = i + 1;
        return (
          <div className="tt-model" key={i}>
            <div className="tt-plan-head">
              <strong>
                Model {n}
                {i === 0 && steps.length > 1 ? " · Lead" : ""}
              </strong>
              <span className="tt-grow" />
              {i > 0 && !readOnly && (
                <button
                  type="button"
                  className="tt-icon"
                  aria-label={"Move model " + n + " up"}
                  title="Move up"
                  disabled={busy}
                  onClick={() => {
                    const next = steps.slice();
                    next[i] = steps[i - 1]!;
                    next[i - 1] = step;
                    setPlan({ ...plan, steps: next });
                  }}
                >
                  <ChevronUp size={14} />
                </button>
              )}
              {!readOnly && (
                <button
                  type="button"
                  className="tt-icon"
                  aria-label={"Remove model " + n}
                  disabled={busy}
                  onClick={() => {
                    setPlan({ ...plan, steps: steps.filter((_, j) => j !== i) });
                    if (steps.length === 1) setPickup(false);
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <ModelSwitch
              label={"Model " + n}
              models={readOnly ? models.filter((m) => sameModel(m, step)) : models}
              disabled={busy}
              value={step}
              hideEffort={!!readOnly}
              change={(choice) =>
                change(i, {
                  driver: choice.driver,
                  model: choice.model,
                  instanceId: choice.instanceId,
                  effort: readOnly ? step.effort : choice.effort,
                })
              }
              allowText={
                readOnly
                  ? undefined
                  : () =>
                      change(i, { driver: "", model: "", instanceId: undefined, effort: undefined })
              }
            />
            {index === -1 && (
              <input
                aria-label={"Model name " + n}
                disabled={disabled}
                required
                placeholder="Requested model name or ID"
                maxLength={256}
                value={step.model}
                onChange={(e) => change(i, { driver: "", model: e.target.value })}
              />
            )}
            <label>
              Role
              <input
                aria-label={"Role " + n}
                disabled={disabled}
                required
                maxLength={80}
                value={step.role}
                onChange={(e) => change(i, { role: e.target.value })}
              />
            </label>
            <label>
              Instructions
              <textarea
                aria-label={"Instructions " + n}
                disabled={disabled}
                rows={2}
                maxLength={2400}
                placeholder="What should this model do?"
                value={step.instructions}
                onChange={(e) => change(i, { instructions: e.target.value })}
              />
            </label>
          </div>
        );
      })}
      {steps.length > 0 && (
        <p className="tt-hint">
          {state.sample ? "Plans stay in this demo." : "The plan is visible in the GitHub issue."}
          {steps.length > 1 ? " The lead coordinates the other models through T3 delegation." : ""}
        </p>
      )}
      <label className="tt-pickup">
        <input
          aria-label="Pickup"
          type="checkbox"
          disabled={busy || (!pickup && !!problem)}
          checked={pickup}
          onChange={(e) => {
            if (e.target.checked && !steps.length) add();
            setPickup(e.target.checked);
          }}
        />
        <span className="tt-cbx" aria-hidden="true" />
        <span>
          <strong>Pickup</strong>{" "}
          <span className="tt-local">{state.sample ? "Simulated" : "This device"}</span>
          <span className="tt-hint">
            {problem ?? "Claim this card and start the lead model when it reaches To do."}
          </span>
        </span>
      </label>
      {pickup && !problem && (
        <p className="tt-hint">
          {state.sample
            ? "Uses a simulated runner. No AI calls."
            : "Runs once in a separate worktree while T3 is open. Approval-required mode. Model usage may cost money."}{" "}
          {existing && issueLane(existing) !== "todo"
            ? "Waits for To do."
            : "Starts when you save."}
        </p>
      )}
      {warning && <Warning>{warning}</Warning>}
    </div>
  );
}

export function IssuePlan({ card, state }: { card: IssueDetail; state: BoardState }) {
  const original = readPlan(card.body);
  const [plan, setPlan] = useState(original.plan);
  const [editing, setEditing] = useState(false);
  const [pickup, setPickup] = useState(false);
  const [copy, setCopy] = useState("");
  const status = state.queue.status(card.number);
  const automatic = state.automatic?.history.find((e) => e.number === card.number);
  const [expected, setExpected] = useState(status);
  const busy = state.busy !== null;
  const waiting = status === "waiting";
  const open = card.state.category === "open";
  const hasPlan = !!original.plan.steps.length;
  const blocked = pickupBlocker(card);
  const canConfigure = open && (card.access.edit || hasPlan) && status !== "starting" && !waiting;
  if (original.invalid)
    return (
      <Warning>
        Couldn’t read this model plan. Check its markers in GitHub before running it.
      </Warning>
    );
  if (!hasPlan && !canConfigure && !status && !automatic) return null;
  if (editing)
    return (
      <div className="tt-plan-edit">
        <PlanEditor
          state={state}
          plan={plan}
          setPlan={setPlan}
          pickup={pickup}
          setPickup={setPickup}
          blocked={blocked}
          readOnly={!card.access.edit}
          existing={card}
        />
        {pickup && (
          <div className="tt-reviewed">
            <strong>Review the exact issue text</strong>
            <pre>{card.title + "\n" + original.description}</pre>
          </div>
        )}
        <div className="tt-actions">
          <button
            type="button"
            disabled={busy}
            className="tt-secondary"
            onClick={() => {
              setPlan(original.plan);
              setPickup(false);
              setEditing(false);
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              busy ||
              (pickup && !!(blocked || validation(state, plan))) ||
              (!card.access.edit && !pickup)
            }
            className="tt-primary"
            onClick={() => state.configure(card, plan, pickup, expected)}
          >
            {pickup
              ? issueLane(card) === "todo"
                ? "Save & start Pickup"
                : "Save & enable Pickup"
              : "Save plan"}
          </button>
        </div>
      </div>
    );
  return (
    <div className="tt-plan">
      <div className="tt-plan-head">
        <Bot size={16} />
        <strong>Model plan</strong>
        <span className="tt-grow" />
        {canConfigure && (
          <button
            type="button"
            disabled={busy}
            className="tt-secondary"
            onClick={() => {
              setExpected(status);
              if (!hasPlan)
                setPlan({ mode: "sequential", steps: [newStep(0, state.queue.models[0])] });
              else
                setPlan({
                  ...original.plan,
                  steps: original.plan.steps.map((step) => {
                    const connection = choiceFor(state.queue.models, step);
                    return connection?.instanceId
                      ? { ...step, instanceId: connection.instanceId }
                      : step;
                  }),
                });
              setEditing(true);
            }}
          >
            {hasPlan ? (card.access.edit ? "Edit plan & Pickup" : "Configure Pickup") : "Add model"}
          </button>
        )}
      </div>
      {hasPlan && (
        <>
          {original.plan.steps.length > 1 && (
            <div className="tt-context">
              {original.plan.mode === "parallel" ? "In parallel" : "In order"} · First model leads
            </div>
          )}
          {original.plan.steps.map((step, i) => (
            <div className="tt-step" key={i}>
              <strong>
                {i + 1}. {step.role}
              </strong>
              <span className="tt-hint">{modelName(step)}</span>
              {step.instructions && <p>{step.instructions}</p>}
            </div>
          ))}
          <div className="tt-wrap">
            <button
              className="tt-secondary"
              disabled={busy}
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(workPrompt(card));
                  setCopy("Copied");
                } catch {
                  setCopy("Select the prompt below");
                }
              }}
            >
              {copy === "Copied" ? <Check size={13} /> : <Copy size={13} />}
              {copy || "Copy agent prompt"}
            </button>
          </div>
          {copy && copy !== "Copied" && (
            <textarea
              readOnly
              aria-label="Agent prompt"
              value={workPrompt(card)}
              onFocus={(e) => e.currentTarget.select()}
            />
          )}
        </>
      )}
      {automatic && (
        <div className="tt-hint">
          {automatic.state === "held" ? "Held for review · " : "Assigned Pickup · "}
          {automatic.message}
        </div>
      )}
      {waiting ? (
        <label className="tt-pickup">
          <input
            type="checkbox"
            checked
            aria-label="Pickup"
            disabled={busy}
            onChange={() => state.stopPickup(card)}
          />
          <span className="tt-cbx" aria-hidden="true" />
          <span>
            <strong>Pickup</strong>
            <span className="tt-hint">Waiting for To do on this device. Uncheck to cancel.</span>
          </span>
        </label>
      ) : (
        status && <p className="tt-hint">{pickupMessage(card.number, status, state.sample)}</p>
      )}
    </div>
  );
}
