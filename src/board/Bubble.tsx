import {
  Focus,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Scan,
  Search,
  X,
  MousePointer2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Avatar, KindIcon } from "./Cards";
import { Branch, TaskNode } from "./GraphNodes";
import { describeError } from "./actions.ts";
import {
  layoutGraph,
  offsetGraph,
  poolKey,
  teamFor,
  type Group,
  type Point,
} from "./teamLayout.ts";
import type { CardControls } from "./CardMenu";
import { laneOf, same, type Card, type GitHub, type Person } from "./model.ts";
import type { BoardState } from "./useBoard";

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const origin = { x: 0, y: 0 };
type Gesture = { start: Point; initial: Point; key?: string; id: number };
function link(from: Point, to: Point, endOffset: number) {
  const dx = to.x - from.x,
    dy = to.y + endOffset - from.y;
  const bend = (dx < 0 ? -1 : 1) * 0.075;
  return (
    "M" +
    from.x +
    " " +
    from.y +
    " q " +
    (dx / 2 - dy * bend) +
    " " +
    (dy / 2 + dx * bend) +
    " " +
    dx +
    " " +
    dy
  );
}
type Props = {
  state: BoardState;
  github: GitHub;
  shown: Card[];
  drag: Card | undefined;
  controls: CardControls;
  launch: (cards: Card[]) => void;
};
export function Bubble({ state, github, shown, drag, controls, launch }: Props) {
  const [candidates, setCandidates] = useState<readonly Person[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [person, setPerson] = useState("");
  const [near, setNear] = useState("");
  const [task, setTask] = useState<number | null>(null);
  const [find, setFind] = useState(false);
  const [search, setSearch] = useState("");
  const [size, setSize] = useState({ w: 480, h: 480 });
  const [pan, setPan] = useState(origin);
  const [zoom, setZoom] = useState<number | null>(null);
  const [offsets, setOffsets] = useState<Record<string, Point>>({});
  const [lane, setLane] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const moved = useRef(false);
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    void github.candidates(controller.signal).then(
      (result) => {
        if (live) {
          setCandidates(result.people);
          setError("");
        }
      },
      (reason) => {
        if (live) setError(describeError(reason));
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [github, retry]);
  useLayoutEffect(() => {
    const el = frame.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(el);
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element).closest(".tt-find-panel,.tt-inspector")) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const current = Number(el.dataset.zoom || 1);
        const next = clamp(current * Math.exp(-event.deltaY * 0.003), 0.1, 1.85);
        const bounds = el.getBoundingClientRect();
        const x = event.clientX - bounds.left - bounds.width / 2;
        const y = event.clientY - bounds.top - bounds.height / 2;
        setPan((p) => ({
          x: x - ((x - p.x) * next) / current,
          y: y - ((y - p.y) * next) / current,
        }));
        setZoom(next);
      } else setPan((old) => ({ x: old.x - event.deltaX, y: old.y - event.deltaY }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  const layout = useMemo(() => {
    const cards = lane ? shown.filter((c) => laneOf(c) === lane) : shown;
    const team = teamFor(candidates, state.cards, state.viewer);
    return layoutGraph(team, cards, size.w, size.h);
  }, [lane, shown, candidates, state.cards, state.viewer, size.w, size.h]);
  const { groups, leaves } = offsetGraph(layout, offsets);
  const byKey = new Map(groups.map((p) => [p.key, p]));
  const selected = byKey.get(person);
  const extent = [...groups, ...leaves].reduce(
    (s, p) => ({
      w: Math.max(s.w, 2 * Math.abs(p.x) + 156),
      h: Math.max(s.h, 2 * Math.abs(p.y) + ("key" in p ? 135 : 84)),
    }),
    { w: 200, h: 180 },
  );
  const fit = clamp(Math.min((size.w - 30) / extent.w, (size.h - 98) / extent.h), 0.1, 1.15);
  const scale = zoom ?? Math.max(0.76, Math.min(1.05, fit));
  const center = { x: size.w / 2 + pan.x, y: size.h / 2 + pan.y };
  const reset = () => {
    setZoom(null);
    setPan(origin);
    setFind(false);
    setSearch("");
    setPerson("");
  };
  const focus = (node: Group) => {
    setPerson(node.key);
    setPan({ x: -node.x, y: -node.y });
    setZoom(1);
    setFind(false);
    setSearch("");
  };
  const query = search.trim().replace(/^@/, "").toLowerCase();
  const matches = groups.filter((n) =>
    (n.key === poolKey ? "unclaimed" : n.key.toLowerCase()).includes(query),
  );
  const active = drag ? "" : near || selected?.key || "";
  const hovered = drag ? undefined : leaves.find((leaf) => leaf.card.number === task);
  const highlighted = (key: string) =>
    hovered ? hovered.keys.includes(key) : !active || key === active;
  const linked = (key: string, n: number) =>
    !drag && (hovered ? hovered.card.number === n : active === key);
  const canvasStyle = {
    "--sx": center.x + "px",
    "--sy": center.y + "px",
    "--cell": scale * 26 + "px",
    "--major": scale * 130 + "px",
  } as CSSProperties;
  return (
    <div className="tt-bubble">
      <div
        className="tt-map"
        ref={frame}
        style={canvasStyle}
        tabIndex={0}
        data-zoom={scale}
        data-compact={scale < 0.56 || undefined}
        aria-label="Team graph. Drag a task to assign it. Drag a portrait to arrange it. Pan with the arrow keys. Home to center."
        onKeyDown={(e) => {
          if (e.key === "Escape" && (find || person)) {
            e.stopPropagation();
            setFind(false);
            setPerson("");
            return;
          }
          if (e.target !== e.currentTarget) return;
          if (e.key === "Home") {
            e.preventDefault();
            reset();
          }
          if (e.key.startsWith("Arrow")) {
            e.preventDefault();
            setPan((p) => ({
              x: p.x + (e.key === "ArrowLeft" ? 50 : e.key === "ArrowRight" ? -50 : 0),
              y: p.y + (e.key === "ArrowUp" ? 50 : e.key === "ArrowDown" ? -50 : 0),
            }));
          }
        }}
        onPointerDown={(e) => {
          moved.current = false;
          if (e.button !== 0 || drag) return;
          const target = e.target as Element;
          const node = target.closest<HTMLButtonElement>(".tt-person");
          if (
            !node &&
            target.closest(
              "button,input,.tt-leaf,.tt-map-tools,.tt-find-panel,.tt-inspector,.tt-map-info",
            )
          )
            return;
          setFind(false);
          const key = node?.dataset.login;
          gesture.current = {
            start: { x: e.clientX, y: e.clientY },
            initial: key ? (offsets[key] ?? origin) : pan,
            ...(key ? { key } : {}),
            id: e.pointerId,
          };
          (node ?? e.currentTarget).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const action = gesture.current;
          if (!action || action.id !== e.pointerId) return;
          const dx = e.clientX - action.start.x,
            dy = e.clientY - action.start.y;
          if (!moved.current && Math.hypot(dx, dy) < 4) return;
          moved.current = true;
          const key = action.key;
          if (key)
            setOffsets((s) => ({
              ...s,
              [key]: { x: action.initial.x + dx / scale, y: action.initial.y + dy / scale },
            }));
          else setPan({ x: action.initial.x + dx, y: action.initial.y + dy });
        }}
        onClickCapture={(e) => {
          if (moved.current && e.detail) {
            e.stopPropagation();
            moved.current = false;
          }
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setPerson("");
        }}
        onLostPointerCapture={() => {
          gesture.current = null;
        }}
      >
        <div
          className="tt-map-world"
          style={{
            transform: "translate(" + center.x + "px," + center.y + "px) scale(" + scale + ")",
          }}
        >
          <svg className="tt-bonds" width="1" height="1" aria-hidden="true">
            {groups.map((g) => (
              <path
                key={g.key}
                d={link(origin, g, 0)}
                data-trunk=""
                data-active={(!!(active || hovered) && highlighted(g.key)) || undefined}
              />
            ))}
            {leaves.map((t) =>
              t.keys.map((k) => {
                const parent = byKey.get(k);
                return parent ? (
                  <path
                    key={k + "/" + t.card.number}
                    d={link(parent, t, 0)}
                    data-lane={laneOf(t.card)}
                    data-muted={(!!(active || hovered) && !linked(k, t.card.number)) || undefined}
                    data-active={linked(k, t.card.number) || undefined}
                  />
                ) : null;
              }),
            )}
          </svg>
          <button
            className="tt-hub"
            onClick={state.browseUpdates}
            title="Switch update"
            aria-label="Choose graph update"
          >
            <span>
              <Layers size={21} />
            </span>
            <strong dir="auto">{state.update?.name ?? "All updates"}</strong>
          </button>
          {groups.map((node) => (
            <Branch
              key={node.key}
              node={node}
              sample={state.sample}
              drag={drag}
              mine={same(node.key, state.viewer)}
              active={person === node.key || !!hovered?.keys.includes(node.key)}
              muted={!highlighted(node.key)}
              hover={setNear}
              focus={() => setPerson((old) => (old === node.key ? "" : node.key))}
            />
          ))}
          {leaves.map((leaf) => (
            <TaskNode
              leaf={leaf}
              key={leaf.card.number}
              state={state}
              controls={controls}
              hover={setTask}
              highlight={leaf.keys.some((k) => linked(k, leaf.card.number))}
              muted={!!(active || hovered) && !leaf.keys.some((k) => linked(k, leaf.card.number))}
            />
          ))}
        </div>
        <div className="tt-map-tools">
          <button
            onClick={() => setFind(!find)}
            className="tt-map-find"
            aria-label="Find teammate"
            aria-expanded={find}
          >
            <Search size={14} />
            <span>Find teammate</span>
          </button>
          <span className="tt-grow" />
          {!!Object.keys(offsets).length && (
            <button
              className="tt-map-find"
              title="Reset positions"
              aria-label="Reset positions"
              onClick={() => {
                reset();
                setOffsets({});
              }}
            >
              <RotateCcw size={14} />
            </button>
          )}
          <div className="tt-zoom">
            <button
              title="Zoom out"
              aria-label="Zoom out"
              disabled={scale <= 0.1}
              onClick={() => setZoom(clamp(scale - 0.15, 0.1, 1.85))}
            >
              <Minus size={13} />
            </button>
            <button title="Reset view" aria-label="Reset view" onClick={reset}>
              {Math.round(100 * scale)}%
            </button>
            <button
              title="Zoom in"
              aria-label="Zoom in"
              disabled={scale >= 1.85}
              onClick={() => setZoom(clamp(scale + 0.15, 0.1, 1.85))}
            >
              <Plus size={13} />
            </button>
            <button
              title="Fit team"
              aria-label="Fit team"
              onClick={() => {
                reset();
                setZoom(fit);
              }}
            >
              <Scan size={14} />
            </button>
          </div>
        </div>
        {find && (
          <div className="tt-find-panel">
            <input
              autoFocus
              aria-label="Find teammate by name"
              placeholder="Find a teammate…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div>
              {matches.map((n) => (
                <button key={n.key} onClick={() => focus(n)}>
                  {n.member ? (
                    <>
                      <Avatar person={n.member.person} />@{n.key}
                    </>
                  ) : (
                    "Unclaimed"
                  )}
                  <span className="tt-grow" />
                  <Focus size={13} />
                </button>
              ))}
              {!matches.length && <p>No matches</p>}
            </div>
          </div>
        )}
        {error && (
          <div className="tt-map-info">
            <p>{error}</p>
            <button onClick={() => setRetry(retry + 1)}>Refresh team</button>
          </div>
        )}
        <div className="tt-map-floor">
          <div className="tt-legend" role="group" aria-label="Filter graph by status">
            {(
              [
                ["todo", "To do"],
                ["doing", "In progress"],
                ["review", "In review"],
              ] as const
            ).map(([key, title]) => (
              <button
                key={key}
                aria-pressed={lane === key}
                data-lane={key}
                onClick={() => {
                  reset();
                  setLane(lane === key ? "" : key);
                }}
              >
                <i />
                {title}
              </button>
            ))}
          </div>
          <div className="tt-map-help">
            <MousePointer2 size={12} />{" "}
            {drag ? "Drop on a teammate to assign" : "Drag a task to assign"}
          </div>
        </div>
        {selected && !drag && (
          <div className="tt-inspector">
            <div className="tt-plan-head">
              <strong>{selected.member ? "@" + person : "Unclaimed"}</strong>
              <span className="tt-hint">{selected.cards.length} open</span>
              <span className="tt-grow" />
              <button className="tt-icon" aria-label="Close teammate" onClick={() => setPerson("")}>
                <X size={14} />
              </button>
            </div>
            {!selected.cards.length && <p className="tt-hint">No open work in this view.</p>}
            <div className="tt-inspector-list">
              {selected.cards.map((card) => (
                <button key={card.number} onClick={() => void state.show(card)}>
                  <KindIcon card={card} />
                  <span>{card.title}</span>
                </button>
              ))}
            </div>
            {!!selected.cards.length && (
              <button className="tt-secondary" onClick={() => launch(selected.cards)}>
                {selected.cards.length === 1
                  ? "Start task"
                  : "Start " + selected.cards.length + " tasks"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
