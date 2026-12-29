import {
  Check,
  ChevronDown,
  ExternalLink,
  Layers,
  ListChecks,
  Plus,
  Square,
  SquareCheck,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { SearchField } from "./SearchField";
import { Windowed } from "./Windowed";
import { KindIcon } from "./Cards";
import { Modal, Warning } from "./Modal";
import { laneOf, laneTitle, matches, noFilters, same, type GitHub, type Repo } from "./model.ts";
import { editable, progress, type Update } from "./updates.ts";
import type { BoardState } from "./useBoard";

export function UpdateBar({
  state,
  clearFilters,
  children,
}: {
  state: BoardState;
  clearFilters: () => void;
  children: ReactNode;
}) {
  const { update, selection, updates, cards, busy } = state;
  const label =
    selection === null
      ? "All updates"
      : (update?.name ??
        updates.find((item) => item.number === selection)?.name ??
        "Update #" + selection);
  const { done, total, closed } = progress(cards);
  const missing = (update?.members.length ?? cards.length) - cards.length;
  const browse = () => {
    clearFilters();
    state.browseUpdates();
  };
  return (
    <div className="tt-update-bar">
      <button
        className="tt-update-name"
        aria-label={"Switch update, " + label}
        title={label}
        onClick={browse}
        disabled={busy !== null}
      >
        <Layers size={14} />
        <span dir="auto">{label}</span>
        <ChevronDown size={13} />
      </button>
      {update && (
        <div
          className="tt-progress"
          role="status"
          aria-live="polite"
          title={
            done +
            " completed · " +
            closed +
            " closed · " +
            missing +
            (state.syncing ? " loading" : " unavailable")
          }
        >
          {missing > 0 && state.syncing && (
            <span className="tt-meter tt-fetch-meter">
              <i style={{ width: (100 * cards.length) / update.members.length + "%" }} />
            </span>
          )}
          {!!total && !missing && (
            <span className="tt-meter">
              <i style={{ width: (100 * done) / total + "%" }} />
            </span>
          )}
          <span>
            {missing > 0
              ? (state.syncing ? "Loading " : "") +
                cards.length +
                "/" +
                update.members.length +
                (state.syncing ? "" : " loaded")
              : !total && !closed
                ? "No cards"
                : done + "/" + total + " done"}
          </span>
          {closed > 0 && !missing && <span className="tt-closed-count"> · {closed} closed</span>}
        </div>
      )}
      <span className="tt-grow" />
      {children}
      {update ? (
        <button
          className="tt-update-action"
          onClick={state.manageCards}
          disabled={busy !== null}
          aria-label="Manage cards"
          title="Manage cards"
        >
          <ListChecks size={15} />
          <span>{editable(update) ? "Manage cards" : "View cards"}</span>
        </button>
      ) : (
        <button
          className="tt-update-action"
          onClick={browse}
          disabled={busy !== null}
          aria-label="New update"
          title="New update"
        >
          <Plus size={14} />
          <span>New update</span>
        </button>
      )}
    </div>
  );
}

type PickerProps = { state: BoardState; repo: Repo };

export function UpdatePicker({ state, repo }: PickerProps) {
  const [name, setName] = useState("");
  const busy = state.busy !== null;
  const duplicate = state.updates.some((item) => same(name.trim(), item.name));
  return (
    <Modal title="Updates" close={state.close} busy={busy}>
      <div className="tt-members tt-update-list">
        <button
          className="tt-member"
          disabled={busy}
          aria-pressed={state.selection === null}
          onClick={() => state.chooseUpdate(null)}
        >
          <Layers size={16} /> All updates {state.selection === null && <Check size={14} />}
        </button>
        {state.updates.map((update) => (
          <button
            key={update.number}
            aria-label={update.name}
            disabled={busy}
            className="tt-member"
            aria-pressed={state.selection === update.number}
            onClick={() => state.chooseUpdate(update.number)}
          >
            <span dir="auto">{update.name}</span>
            <small>
              {update.archived ? "Archived · " : ""}#{update.number}
            </small>
            {state.selection === update.number && <Check size={14} />}
          </button>
        ))}
      </div>
      <form
        className="tt-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !duplicate && !busy) state.createUpdate(name);
        }}
      >
        <label>
          New update
          <input
            placeholder="Update 4"
            value={name}
            maxLength={72}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <p className="tt-hint">
          {repo.sample
            ? "Sample updates are shared by the practice profiles until reload."
            : "Creates one GitHub tracking issue in " +
              repo.name +
              ". Everyone with access can see its list of cards."}
        </p>
        {duplicate && <Warning>That update already exists.</Warning>}
        {state.dialogError && <Warning>{state.dialogError}</Warning>}
        <div className="tt-actions">
          <button type="button" className="tt-secondary" disabled={busy} onClick={state.close}>
            Cancel
          </button>
          <button type="submit" className="tt-primary" disabled={busy || !name.trim() || duplicate}>
            <Plus size={14} />
            Create update
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function UpdateMembers({
  state,
  repo,
  github,
  update,
}: PickerProps & { github: GitHub; update: Update }) {
  // Retain off-page or temporarily inaccessible cards unless explicitly removed.
  const [members, setMembers] = useState(update.members);
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const busy = state.busy !== null;
  const writable = editable(update);
  const original = new Set(update.members.map((item) => item.number));
  const selected = new Set(members.map((item) => item.number));
  const changed =
    selected.size !== original.size || members.some((member) => !original.has(member.number));
  const cards = state.repositoryCards
    .filter(
      (card) =>
        (!(onlySelected || !writable) || selected.has(card.number)) &&
        matches(card, { ...noFilters, text: query }, state.viewer),
    )
    .sort((a, b) => Number(original.has(b.number)) - Number(original.has(a.number)));
  return (
    <Modal title="Update cards" busy={busy} close={state.close}>
      <div className="tt-context">
        <strong dir="auto">{update.name}</strong> · {members.length} selected
      </div>
      <p className="tt-hint">
        {!writable
          ? "This update is read-only. Editing requires access to its open tracking issue."
          : repo.sample
            ? "Choose the issues and pull requests in this sample update."
            : "Saves the list in GitHub issue #" +
              update.number +
              ". Removing a card leaves the issue or pull request unchanged."}
      </p>
      <SearchField
        aria-label="Find cards"
        placeholder="Search cards by name or #number"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {writable && (
        <div className="tt-scopes" role="group" aria-label="Show update candidates">
          <button aria-pressed={!onlySelected} onClick={() => setOnlySelected(false)}>
            Repository
          </button>
          <button aria-pressed={onlySelected} onClick={() => setOnlySelected(true)}>
            Selected
          </button>
        </div>
      )}
      <div className="tt-members tt-update-list">
        {!cards.length && <p className="tt-hint">No matching cards loaded.</p>}
        <Windowed
          items={cards}
          estimate={58}
          gap={3}
          render={(card) => {
            const checked = selected.has(card.number);
            const Mark = checked ? SquareCheck : Square;
            return (
              <button
                className="tt-member tt-update-row"
                key={card.number}
                aria-pressed={checked}
                aria-label={"Include #" + card.number + " " + card.title}
                disabled={!writable || busy}
                onClick={() =>
                  setMembers(
                    checked
                      ? members.filter((item) => item.number !== card.number)
                      : [...members, { number: card.number, kind: card.kind }],
                  )
                }
              >
                <Mark size={16} />
                <span className="tt-update-row-title" dir="auto">
                  {card.title}
                </span>
                <KindIcon card={card} />
                <small>{laneTitle(laneOf(card))}</small>
              </button>
            );
          }}
        />
        {state.syncing && (
          <p className="tt-hint" role="status">
            Loading older cards…
          </p>
        )}
      </div>
      {state.dialogError && <Warning>{state.dialogError}</Warning>}
      <div className="tt-actions">
        {!repo.sample && (
          <button
            className="tt-secondary"
            disabled={busy}
            onClick={() => {
              state.close();
              github.open(update.issue);
            }}
          >
            Open #{update.number}
            <ExternalLink size={12} />
          </button>
        )}
        <button className="tt-secondary" disabled={busy} onClick={state.close}>
          {writable ? "Cancel" : "Close"}
        </button>
        {writable && (
          <button
            className="tt-primary"
            disabled={busy || !changed}
            onClick={() => state.changeMembers(update, members)}
          >
            <Check size={14} />
            Save cards
          </button>
        )}
      </div>
    </Modal>
  );
}
