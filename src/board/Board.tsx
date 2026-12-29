import {
  DndContext,
  DragOverlay,
  getClientRect,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CirclePlay,
  CircleX,
  Github,
  ListFilter,
  Plus,
  RefreshCw,
  Play,
  SquareCheck,
  Columns3,
  Waypoints,
  Maximize2,
  Minimize2,
  Bot,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Avatar, Avatars, BoardCard, FloatingCard } from "./Cards";
import { Windowed } from "./Windowed";
import { BoardDialog } from "./Dialogs";
import { Modal } from "./Modal";
import { UpdateBar } from "./UpdatePicker";
import {
  isStatus,
  laneOf,
  lanes,
  matches,
  noFilters,
  owners,
  prioritizeMine,
  validMove,
  isOpenLane,
  type Card,
  type Filters,
  type GitHub,
  type Lane,
  type Person,
  type Repo,
} from "./model.ts";
import { useBoard, type BoardState } from "./useBoard";
import type { SampleTeam } from "./sample";
import type { Pickups, Target } from "./pickup.ts";
import { CardMenu, type Menu, type CardControls } from "./CardMenu";
import { StartTasks } from "./StartTasks";
import { AutoPickup } from "./AutoPickup";
import { Bubble } from "./Bubble";
import "./board.css";
import "./tasks.css";
import "./bubble.css";
import "./surface.css";
import "./controls.css";
import "./uiverse.css";
import { SearchField } from "./SearchField";

type Props = {
  github: GitHub;
  queue: Pickups;
  targets: Target[];
  showGraphExample?: boolean;
  repo: Repo;
  repos: Repo[];
  onSelect: (id: string) => void;
  visible: boolean;
  sampleTeam?: SampleTeam | undefined;
  renderBody?: ((text: string) => ReactNode) | undefined;
};

const icons = {
  todo: CircleDashed,
  doing: CirclePlay,
  review: CircleDot,
  done: CircleCheck,
  closed: CircleX,
};

function invalidDrop(card: Card | undefined, id: Lane) {
  return !!card && laneOf(card) !== id && !validMove(card, id);
}

function dropHint(card: Card, to: Lane) {
  if (to === "closed") return card.kind === "pr" ? "Close without merging" : "Close as not planned";
  if (to === "done") return card.kind === "pr" ? "Review merge" : "Review completion";
  if (!isOpenLane(laneOf(card))) return "Reopen here";
  if (card.kind === "pr") return to === "review" ? "Mark ready" : "Convert to draft";
  return "Move here";
}

function LaneJump({
  id,
  title,
  count,
  drag,
  jump,
}: {
  id: Lane;
  title: string;
  count: number;
  drag: Card | undefined;
  jump: (lane: Lane) => void;
}) {
  // The bottom strip is a second drop target for columns outside a narrow panel.
  const blocked = invalidDrop(drag, id);
  const { setNodeRef, isOver } = useDroppable({ id: "nav:" + id, disabled: blocked });
  return (
    <button
      ref={setNodeRef}
      data-lane={id}
      data-hover={isOver || undefined}
      disabled={blocked}
      onClick={() => jump(id)}
    >
      <span className="tt-dot" />
      {id === "doing" ? "Doing" : id === "review" ? "Review" : title}
      <span>{count}</span>
    </button>
  );
}

function Column({
  id,
  title,
  cards,
  state,
  filtered,
  drag,
  newCard,
  controls,
}: {
  id: Lane;
  title: string;
  cards: Card[];
  state: BoardState;
  filtered: boolean;
  drag: Card | undefined;
  newCard: () => void;
  controls: CardControls;
}) {
  const blocked = invalidDrop(drag, id);
  const { isOver, setNodeRef } = useDroppable({ id, disabled: !!blocked });
  const Icon = icons[id];
  const showDrop = !!drag && laneOf(drag) !== id && !blocked;
  return (
    <section
      className="tt-lane"
      data-lane={id}
      data-hover={showDrop && isOver ? "" : undefined}
      data-blocked={blocked || undefined}
      ref={setNodeRef}
      aria-label={title}
    >
      <div className="tt-lane-head">
        <Icon className="tt-lane-icon" size={15} />
        <h3>{title}</h3>
        <span className="tt-count">{cards.length}</span>
        {id === "todo" && (
          <button
            className="tt-icon tt-add"
            aria-label="Add a card to To do"
            title="New issue"
            onClick={newCard}
            disabled={state.busy !== null || !state.canCreate}
          >
            <Plus />
          </button>
        )}
      </div>
      <div className="tt-lane-list">
        {showDrop && isOver && <div className="tt-drop">{dropHint(drag, id)}</div>}
        <Windowed
          items={cards}
          estimate={id === "todo" || id === "doing" ? 147 : 122}
          gap={8}
          dragging={drag?.number}
          render={(card) => (
            <BoardCard
              controls={controls}
              key={card.number}
              card={card}
              pickup={card.kind === "issue" ? state.queue.status(card.number) : undefined}
              viewer={state.viewer}
              busy={state.busy === card.number}
              disabled={state.busy !== null}
              open={state.show}
              claim={state.assign}
            />
          )}
        />
        {!cards.length && !(showDrop && isOver) && (
          <div className="tt-empty">
            {filtered ? (
              "No matches"
            ) : id === "todo" ? (
              <button onClick={newCard} disabled={state.busy !== null || !state.canCreate}>
                <Plus size={13} />
                Add a card
              </button>
            ) : id === "done" ? (
              "Completed work"
            ) : id === "closed" ? (
              "Canceled issues and unmerged PRs"
            ) : (
              "Drop cards here"
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function FilterDialog({
  filters,
  change,
  people,
  labels,
  close,
}: {
  filters: Filters;
  change: (filters: Filters) => void;
  people: Person[];
  labels: string[];
  close: () => void;
}) {
  return (
    <Modal title="Filter cards" close={close} busy={false}>
      <label>
        Type
        <select
          value={filters.kind}
          onChange={(e) => change({ ...filters, kind: e.target.value as Filters["kind"] })}
        >
          <option value="all">Issues and pull requests</option>
          <option value="issue">Issues</option>
          <option value="pr">Pull requests</option>
        </select>
      </label>
      <label>
        Label
        <select
          value={filters.label}
          onChange={(e) => change({ ...filters, label: e.target.value })}
        >
          <option value="">Any label</option>
          {labels.map((label) => (
            <option value={label} key={label}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="tt-members">
        <strong>Assignee or PR author</strong>
        <button
          className="tt-member"
          aria-pressed={!filters.person}
          onClick={() => change({ ...filters, person: "" })}
        >
          <UserRound size={17} />
          Anyone{!filters.person && <Check size={15} />}
        </button>
        {people.map((person) => (
          <button
            key={person.login}
            className="tt-member"
            aria-pressed={filters.person === person.login}
            onClick={() =>
              change({
                ...filters,
                scope: "all",
                person: filters.person === person.login ? "" : person.login,
              })
            }
          >
            <Avatar person={person} />@{person.login}
            {filters.person === person.login && <Check size={15} />}
          </button>
        ))}
      </div>
      <div className="tt-actions">
        <button className="tt-secondary" onClick={() => change(noFilters)}>
          Reset filters
        </button>
        <button className="tt-primary" onClick={close}>
          Show cards
        </button>
      </div>
    </Modal>
  );
}

function RepositoryDialog({
  repos,
  repo,
  onSelect,
  close,
}: Pick<Props, "repos" | "repo" | "onSelect"> & { close: () => void }) {
  return (
    <Modal title="Switch board" close={close} busy={false}>
      <div className="tt-members">
        {repos.map((entry) => (
          <button
            className="tt-member"
            key={entry.id}
            aria-pressed={entry.id === repo.id}
            onClick={() => {
              close();
              onSelect(entry.id);
            }}
          >
            {entry.sample ? <CircleDashed size={17} /> : <Github size={17} />}
            <span>
              {entry.sample ? "Sample board" : entry.name}
              {!entry.sample && entry.host !== "github.com" ? " · " + entry.host : ""}
            </span>
            {entry.id === repo.id && <Check size={15} />}
          </button>
        ))}
      </div>
      <p className="tt-hint">
        To add a board, open a GitHub repository as a project in this T3 environment. Each teammate
        uses their own GitHub sign-in.
      </p>
    </Modal>
  );
}

function Feedback({
  children,
  dismiss,
  error,
}: {
  children: ReactNode;
  dismiss: () => void;
  error?: boolean | undefined;
}) {
  return (
    <div className="tt-notice" data-error={error || undefined} role={error ? "alert" : "status"}>
      {error ? <CircleAlert size={16} /> : <Check size={16} />}
      <span>{children}</span>
      <button className="tt-icon" aria-label="Dismiss" onClick={dismiss}>
        <X />
      </button>
    </div>
  );
}

export function Board({
  github,
  repo,
  repos,
  onSelect,
  visible,
  renderBody,
  sampleTeam,
  queue,
  targets,
  showGraphExample = false,
}: Props) {
  const state = useBoard(
    github,
    visible,
    !!repo.sample,
    repo.sample ? null : "t3trello:update:" + repo.id + ":" + repo.host + "/" + repo.name,
    queue,
    showGraphExample ? 103 : null,
  );
  const [filters, setFilters] = useState(noFilters);
  const [searching, setSearching] = useState(false);
  const [panel, setPanel] = useState<"filters" | "repos" | "profiles" | "pickup" | null>(null);
  const [drag, setDrag] = useState<Card>();
  const [selection, setSelection] = useState<Set<number> | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [launch, setLaunch] = useState<Card[] | null>(null);
  const [bubble, setBubble] = useState(showGraphExample);
  const root = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const container = root.current;
    if (!container || !expanded) return;
    if (!visible) {
      setExpanded(false);
      return;
    }
    container.setAttribute("popover", "manual");
    container.showPopover();
    container.focus({ preventScroll: true });
    return () => {
      if (container.matches(":popover-open")) container.hidePopover();
      container.removeAttribute("popover");
    };
  }, [expanded, visible]);
  const switchMode = (next: boolean) => {
    setBubble(next);
    setSelection(null);
    setDrag(undefined);
    setSearching(false);
  };
  const area = useRef<HTMLDivElement>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 240, tolerance: 6 } }),
  );
  const { cards, busy, viewer, failure, warnings, syncing, syncedAt } = state;
  const people = useMemo(
    () => [...new Map(cards.flatMap(owners).map((person) => [person.login, person])).values()],
    [cards],
  );
  const labels = useMemo(
    () =>
      [
        ...new Set(cards.flatMap((c) => c.labels.filter((l) => !isStatus(l)).map((l) => l.name))),
      ].sort(),
    [cards],
  );
  const chips = [
    filters.person && "@" + filters.person,
    filters.label,
    filters.kind === "all" ? "" : filters.kind === "pr" ? "Pull requests" : "Issues",
  ].filter(Boolean);
  const filtered = chips.length > 0 || !!filters.text || filters.scope !== "all";
  const shown = useMemo(
    () => cards.filter((card) => matches(card, filters, viewer)),
    [cards, filters, viewer],
  );
  const eligible = shown.filter((card) => isOpenLane(laneOf(card)));
  const picked = eligible.filter((card) => selection?.has(card.number));
  const controls: CardControls = {
    selected: selection,
    menu: setMenu,
    assign: state.pickAssignee,
    toggle(card) {
      if (!isOpenLane(laneOf(card))) return;
      const next = new Set(selection);
      if (next.has(card.number)) next.delete(card.number);
      else next.add(card.number);
      setSelection(next);
    },
  };
  const groups = useMemo(
    () =>
      lanes.map((lane) => ({
        ...lane,
        cards: prioritizeMine(
          shown.filter((card) => laneOf(card) === lane.id),
          viewer,
        ),
      })),
    [shown, viewer],
  );
  const clear = () => {
    setFilters(noFilters);
    setSearching(false);
    setSelection(null);
  };
  const closePanel = () => setPanel(null);
  const newCard = () => {
    clear();
    state.start();
  };
  const jump = (id: Lane) => {
    const container = area.current;
    const column = container?.querySelector<HTMLElement>('[data-lane="' + id + '"]');
    if (column && container)
      container.scrollTo({
        left: column.offsetLeft - container.offsetLeft - 12,
        behavior: "smooth",
      });
  };
  const finishDrag = (event: DragEndEvent) => {
    const target = lanes.find(
      (lane) => lane.id === event.over?.id || "nav:" + lane.id === event.over?.id,
    );
    const card = cards.find((item) => item.number === event.active.id);
    setDrag(undefined);
    if (
      bubble &&
      card?.kind === "issue" &&
      typeof event.over?.id === "string" &&
      event.over.id.startsWith("person:")
    ) {
      state.addMember(card, event.over.id.slice("person:".length));
      return;
    }
    if (target && card) state.move(card, target.id);
  };
  const profiles = repo.sample ? sampleTeam : undefined;
  return (
    <div
      className="tt-board"
      tabIndex={-1}
      ref={root}
      data-bubble={bubble || undefined}
      aria-label="T3trello"
      role="region"
      onKeyDown={(e) => {
        if (e.key === "Escape" && selection && !launch && !panel && !state.view && !menu) {
          e.stopPropagation();
          setSelection(null);
        } else if (e.key === "Escape" && expanded && !launch && !panel && !state.view && !menu) {
          e.stopPropagation();
          setExpanded(false);
        }
      }}
      data-sample={repo.sample || undefined}
    >
      <div className="tt-main" inert={!!state.view || !!panel || !!launch || !!menu}>
        <header className="tt-top">
          <div className="tt-brand">
            <span className="tt-logo" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            T3trello
          </div>
          <span className="tt-divider" />
          <button
            className="tt-repo"
            title="Switch board"
            aria-label={"Switch board, " + repo.name}
            disabled={busy !== null}
            onClick={() => setPanel("repos")}
          >
            <Github size={15} />
            <span dir="auto">{repo.name}</span>
            <ChevronDown size={13} />
          </button>
          <span className="tt-grow" />
          <div className="tt-modes" role="group" aria-label="Board view">
            <button
              title="Board"
              aria-label="Board"
              aria-pressed={!bubble}
              onClick={() => switchMode(false)}
            >
              <Columns3 size={14} />
              <span>Board</span>
            </button>
            <button
              title="T3 Bubble"
              aria-label="T3 Bubble"
              aria-pressed={bubble}
              onClick={() => switchMode(true)}
            >
              <Waypoints size={14} />
              <span>Bubble</span>
            </button>
          </div>
          <button
            className="tt-icon tt-bot"
            aria-label="Pickup settings"
            title={state.automatic ? "Assigned Pickup is on" : "Pickup settings"}
            disabled={busy !== null}
            aria-pressed={!!state.automatic}
            onClick={() => setPanel("pickup")}
          >
            <Bot />
          </button>
          {!showGraphExample && (
            <button
              className="tt-icon tt-expand"
              title={expanded ? "Return to panel" : "Expand view"}
              aria-label={expanded ? "Return to panel" : "Expand view"}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          )}
          <button
            className="tt-icon tt-sync"
            aria-label="Refresh board"
            title="Refresh board"
            disabled={syncing || busy !== null}
            onClick={() => void state.refresh(true)}
          >
            <RefreshCw className={syncing ? "tt-spin" : ""} />
          </button>
          <button
            className="tt-primary tt-new"
            disabled={busy !== null || !state.canCreate}
            onClick={newCard}
            aria-label="New card"
          >
            <Plus size={15} />
            <span>New card</span>
          </button>
        </header>

        <div className="tt-control-strip">
          <UpdateBar state={state} clearFilters={clear}>
            {bubble && (
              <>
                <button
                  className="tt-icon"
                  aria-label="Search cards"
                  title="Search cards"
                  onClick={() => setSearching(!searching)}
                >
                  <Search />
                </button>
                <button
                  className="tt-icon"
                  aria-label="Filter cards"
                  title="Filter cards"
                  onClick={() => setPanel("filters")}
                >
                  <ListFilter />
                </button>
              </>
            )}
            <button
              className="tt-update-action tt-multi"
              disabled={busy !== null}
              aria-label="Select cards"
              title="Select cards"
              aria-pressed={!!selection}
              onClick={() => setSelection(selection ? null : new Set())}
            >
              <SquareCheck size={14} />
              <span>Select</span>
            </button>
          </UpdateBar>
          {selection ? (
            <div className="tt-selection">
              <button
                className="tt-icon"
                title="Exit selection"
                aria-label="Exit selection"
                onClick={() => setSelection(null)}
              >
                <X />
              </button>
              <strong>{picked.length} selected</strong>
              <button
                className="tt-load"
                disabled={!eligible.length}
                onClick={() =>
                  setSelection(
                    picked.length === eligible.length
                      ? new Set()
                      : new Set(eligible.map((c) => c.number)),
                  )
                }
              >
                {picked.length === eligible.length && eligible.length ? "Clear" : "Select all"}
              </button>
              <span className="tt-grow" />
              <button
                className="tt-primary"
                aria-label="Start selected tasks"
                disabled={!picked.length}
                onClick={() => setLaunch(picked)}
              >
                <Play size={13} />
                <span>{picked.length === 1 ? "Start task" : "Start tasks"}</span>
              </button>
            </div>
          ) : bubble && !searching ? null : (
            <div className="tt-tools">
              {searching ? (
                <div className="tt-search">
                  <SearchField
                    type="text"
                    autoFocus
                    aria-label="Search cards"
                    value={filters.text}
                    placeholder="Search cards, numbers, labels, people…"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setFilters({ ...filters, text: "" });
                        setSearching(false);
                      }
                    }}
                    onChange={(e) => setFilters({ ...filters, text: e.target.value })}
                  />
                  <button
                    className="tt-icon"
                    aria-label="Close search"
                    onClick={() => {
                      setFilters({ ...filters, text: "" });
                      setSearching(false);
                    }}
                  >
                    <X />
                  </button>
                </div>
              ) : (
                <>
                  <div className="tt-scopes" role="group" aria-label="Show cards">
                    {(["all", "mine", "unclaimed"] as const).map((scope) => {
                      const name =
                        scope === "all" ? "All cards" : scope === "mine" ? "Mine" : "Unclaimed";
                      return (
                        <button
                          key={scope}
                          aria-pressed={filters.scope === scope}
                          disabled={scope === "mine" && !viewer}
                          title={
                            scope === "mine"
                              ? viewer
                                ? "Assigned to you, authored by you or awaiting your review"
                                : "No GitHub identity available"
                              : name
                          }
                          onClick={() => setFilters({ ...filters, scope, person: "" })}
                        >
                          {name}
                          {scope === "all" && <span>{cards.length}</span>}
                        </button>
                      );
                    })}
                  </div>
                  <span className="tt-grow" />
                  {people.length > 0 && (
                    <button
                      className="tt-team"
                      onClick={() => setPanel("filters")}
                      aria-label="Filter by teammate"
                      title="Filter by teammate"
                    >
                      <Avatars people={people} max={4} />
                    </button>
                  )}
                  <button
                    className="tt-icon"
                    title="Search cards"
                    aria-label="Search cards"
                    onClick={() => setSearching(true)}
                  >
                    <Search />
                  </button>
                </>
              )}
              {!bubble && (
                <button
                  className="tt-icon"
                  aria-label="Filter cards"
                  aria-pressed={chips.length > 0}
                  title="Filter cards"
                  onClick={() => setPanel("filters")}
                >
                  <ListFilter />
                </button>
              )}
            </div>
          )}
        </div>
        {chips.length > 0 && (
          <div className="tt-active-filters">
            <button className="tt-chip" onClick={clear} title="Clear filters">
              {chips.join(" · ")}
              <X size={12} />
            </button>
            <span>{shown.length} matching</span>
          </div>
        )}

        {(failure || warnings.length > 0) && (
          <div role="alert" className="tt-failure">
            <CircleAlert size={15} />
            <span>{failure ?? warnings.join(" · ")}</span>
            <button disabled={syncing} onClick={() => void state.refresh(true)}>
              Retry
            </button>
          </div>
        )}

        <DndContext
          sensors={sensors}
          autoScroll={!bubble}
          measuring={bubble ? { droppable: { measure: getClientRect } } : {}}
          collisionDetection={pointerWithin}
          onDragStart={({ active }) => setDrag(cards.find((c) => c.number === active.id))}
          onDragCancel={() => setDrag(undefined)}
          onDragEnd={finishDrag}
        >
          {!visible ? null : bubble ? (
            <Bubble
              key={state.selection ?? "all"}
              state={state}
              github={github}
              shown={shown}
              controls={controls}
              drag={drag}
              launch={setLaunch}
            />
          ) : (
            <>
              <div className="tt-columns" data-moving={!!drag || undefined} ref={area}>
                {!syncedAt && !failure ? (
                  <div role="status" className="tt-loading">
                    Loading board…
                  </div>
                ) : (
                  groups.map((lane) => (
                    <Column
                      controls={controls}
                      key={lane.id}
                      {...lane}
                      state={state}
                      filtered={filtered}
                      drag={drag}
                      newCard={newCard}
                    />
                  ))
                )}
              </div>
              <div className="tt-nav" role="group" aria-label="Jump to column">
                {groups.map(({ id, title, cards: group }) => (
                  <LaneJump
                    key={id}
                    id={id}
                    title={title}
                    count={group.length}
                    drag={drag}
                    jump={jump}
                  />
                ))}
              </div>
            </>
          )}
          <DragOverlay
            dropAnimation={null}
            style={{ pointerEvents: "none", opacity: bubble ? 0.76 : 1 }}
          >
            {drag && <FloatingCard card={drag} />}
          </DragOverlay>
        </DndContext>
        <footer className="tt-footer">
          {repo.sample ? (
            <button
              className="tt-sample"
              onClick={() => setPanel("repos")}
              disabled={busy !== null}
            >
              <span className="tt-dot" />
              Sample board
              <span className="tt-sample-extra">
                {repos.length > 1 ? " · Choose repository" : " · Local changes only"}
              </span>
              <ArrowRight size={12} />
            </button>
          ) : (
            <span className="tt-status">
              <span className="tt-dot" data-stale={failure || warnings.length || undefined} />
              {syncing
                ? state.cached
                  ? "Cached · syncing…"
                  : syncedAt
                    ? "Syncing…"
                    : "Connecting…"
                : failure || warnings.length
                  ? "Sync incomplete"
                  : syncedAt
                    ? "Synced " +
                      syncedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                    : "Connecting…"}
            </span>
          )}
          <span className="tt-grow" />
          {profiles && viewer ? (
            <button
              className="tt-user tt-profile"
              onClick={() => setPanel("profiles")}
              disabled={busy !== null}
              title="Try another teammate’s view"
              aria-label={"Switch sample teammate, @" + viewer}
            >
              <Avatar person={{ login: viewer }} />@{viewer}
              <ChevronDown size={12} />
            </button>
          ) : (
            viewer && (
              <span className="tt-user" title={"GitHub account @" + viewer}>
                <Avatar person={people.find((p) => p.login === viewer) ?? { login: viewer }} />
                <span>@{viewer}</span>
              </span>
            )
          )}
        </footer>
      </div>
      {menu && (
        <CardMenu
          menu={menu}
          state={state}
          github={github}
          dismiss={() => setMenu(null)}
          controls={controls}
          launch={setLaunch}
          picked={picked}
        />
      )}
      {launch && (
        <StartTasks
          state={state}
          github={github}
          repo={repo}
          targets={targets}
          cards={launch}
          close={(finished) => {
            setLaunch(null);
            if (finished) setSelection(null);
          }}
        />
      )}
      {state.notice && !state.view && !panel && !launch && !menu && (
        <Feedback error={state.notice.error} dismiss={() => state.setNotice(null)}>
          {state.notice.text}
        </Feedback>
      )}
      {panel === "repos" && (
        <RepositoryDialog repo={repo} repos={repos} onSelect={onSelect} close={closePanel} />
      )}
      {panel === "pickup" && (
        <AutoPickup state={state} github={github} repo={repo} close={closePanel} />
      )}
      {profiles && panel === "profiles" && (
        <Modal title="View sample as" close={closePanel} busy={false}>
          <p className="tt-hint">
            Try a handoff. Each teammate sees the same sample cards and has their own Mine view.
          </p>
          <div className="tt-members">
            {profiles.people.map((person) => (
              <button
                className="tt-member"
                key={person.login}
                aria-pressed={person.login === viewer}
                onClick={() => {
                  profiles.viewAs(person.login);
                  setFilters({ ...noFilters, scope: filters.scope });
                  setSearching(false);
                  closePanel();
                  state.setNotice(null);
                  void state.refresh();
                }}
              >
                <Avatar person={person} />@{person.login}
                {person.login === viewer && <Check size={15} />}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {panel === "filters" && (
        <FilterDialog
          filters={filters}
          change={setFilters}
          people={people}
          labels={labels}
          close={closePanel}
        />
      )}
      <BoardDialog
        state={state}
        github={github}
        repo={repo}
        renderBody={renderBody}
        launch={setLaunch}
      />
    </div>
  );
}
