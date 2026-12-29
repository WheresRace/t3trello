import { useLayoutEffect, useRef } from "react";
import { CheckSquare, CircleX, ExternalLink, FileText, Play, UserPlus } from "lucide-react";
import { isOpenLane, laneOf, type Card, type GitHub } from "./model.ts";
import type { BoardState } from "./useBoard";

export type Menu = { card: Card; x: number; y: number };
export type CardControls = {
  selected: Set<number> | null;
  toggle: (card: Card) => void;
  assign: (card: Card) => void;
  menu: (value: Menu) => void;
};

export function CardMenu({
  menu,
  state,
  github,
  dismiss,
  controls,
  launch,
  picked,
}: {
  menu: Menu;
  state: BoardState;
  github: GitHub;
  dismiss: () => void;
  controls: CardControls;
  launch: (cards: Card[]) => void;
  picked: Card[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { card, x, y } = menu;
  const open = isOpenLane(laneOf(card));
  const chosen = controls.selected?.has(card.number);
  const tasks = chosen && picked.length ? picked : [card];
  useLayoutEffect(() => {
    const element = ref.current!;
    const area = element.parentElement!.getBoundingClientRect();
    const previous = document.activeElement as HTMLElement | null;
    element.style.left =
      Math.max(5, Math.min(x - area.left, area.width - element.offsetWidth - 6)) + "px";
    element.style.top =
      Math.max(5, Math.min(y - area.top, area.height - element.offsetHeight - 6)) + "px";
    element.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, [x, y]);
  const run = (action: () => void) => {
    dismiss();
    action();
  };
  return (
    <div
      className="tt-menu-layer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <div
        className="tt-menu"
        ref={ref}
        role="menu"
        aria-label={"Actions for #" + card.number}
        onKeyDown={(event) => {
          const choices = Array.from(
            ref.current!.querySelectorAll<HTMLButtonElement>("button:enabled"),
          );
          const i = choices.findIndex((b) => b === event.target);
          if (["Escape", "Tab", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape" || event.key === "Tab") {
              dismiss();
              return;
            }
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? choices.length - 1
                  : (choices.length + i + (event.key === "ArrowUp" ? -1 : 1)) % choices.length;
            choices[next]?.focus();
          }
        }}
      >
        <div className="tt-menu-label">
          #{card.number} · {card.title}
        </div>
        <button role="menuitem" disabled={!open} onClick={() => run(() => launch(tasks))}>
          <Play size={14} />
          {tasks.length === 1 ? "Start task" : "Start " + tasks.length + " tasks"}
        </button>
        <button role="menuitem" disabled={!open} onClick={() => run(() => controls.toggle(card))}>
          <CheckSquare size={14} />
          {chosen ? "Deselect card" : "Select card"}
        </button>
        <div className="tt-rule" />
        <button role="menuitem" onClick={() => run(() => void state.show(card))}>
          <FileText size={14} />
          View details
        </button>
        {open && (
          <button role="menuitem" onClick={() => run(() => controls.assign(card))}>
            <UserPlus size={14} /> {card.kind === "issue" ? "Assign to…" : "Request review…"}
          </button>
        )}
        {open && card.kind === "issue" && !card.assignees.length && (
          <button role="menuitem" onClick={() => run(() => state.assign(card))}>
            <UserPlus size={14} />
            Claim card
          </button>
        )}
        {!state.sample && (
          <button role="menuitem" onClick={() => run(() => github.open(card))}>
            <ExternalLink size={14} />
            Open in T3
          </button>
        )}
        {open && (
          <button
            role="menuitem"
            className="tt-danger"
            onClick={() => run(() => state.move(card, "closed"))}
          >
            <CircleX size={14} />
            {card.kind === "pr" ? "Close pull request…" : "Close issue…"}
          </button>
        )}
      </div>
    </div>
  );
}
