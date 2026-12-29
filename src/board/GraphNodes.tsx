import { useDraggable, useDroppable } from "@dnd-kit/core";
import { Check, GitPullRequest, Inbox, Plus, MoreHorizontal } from "lucide-react";
import { Avatar } from "./Cards";
import { Portrait } from "./Portrait";
import { mayAssign, poolKey, type Group, type Leaf } from "./teamLayout.ts";
import { laneOf, laneTitle, owners, same, type Card } from "./model.ts";
import type { BoardState } from "./useBoard";
import type { CardControls } from "./CardMenu";

export function Branch({
  node,
  drag,
  active,
  focus,
  sample,
  mine,
  hover,
  muted,
}: {
  node: Group;
  drag: Card | undefined;
  active: boolean;
  focus: () => void;
  sample: boolean;
  mine: boolean;
  hover: (key: string) => void;
  muted: boolean;
}) {
  const member = node.member;
  const canDrop = !!member && mayAssign(member, drag);
  const { isOver, setNodeRef } = useDroppable({
    id: "person:" + node.key,
    disabled: !member?.assignable || (!!drag && !canDrop),
  });
  const person = member?.person;
  const count = node.cards.length;
  const label = person ? "@" + person.login : "Unclaimed";
  const already = drag && owners(drag).some((a) => same(a.login, node.key));
  return (
    <button
      ref={setNodeRef}
      className="tt-person"
      style={{ left: node.x, top: node.y }}
      data-active={active || undefined}
      data-mine={mine || undefined}
      data-target={isOver || undefined}
      data-pool={node.key === poolKey || undefined}
      data-muted={muted || (!!drag && !canDrop) || undefined}
      data-login={node.key}
      onMouseEnter={() => hover(node.key)}
      onMouseLeave={() => hover("")}
      onClick={focus}
      aria-label={"View " + label + " · " + count + " open"}
      aria-pressed={active}
      title={
        member?.assignable
          ? "Drop an issue on " + label + " to assign it. Drag the portrait to rearrange."
          : "Show tasks for " + label
      }
    >
      <span className="tt-orbit">
        {!person ? (
          <Inbox size={24} />
        ) : sample ? (
          <Portrait login={person.login} />
        ) : (
          <Avatar person={person} />
        )}
        <span className="tt-workload">{isOver ? <Plus size={13} /> : count}</span>
      </span>
      <span className="tt-node-name" dir="auto">
        {label}
        {mine && <em>you</em>}
      </span>
      {isOver ? (
        <span className="tt-node-hint">Release to assign</span>
      ) : already ? (
        <span className="tt-node-hint">Already assigned</span>
      ) : !member?.assignable && person ? (
        <span className="tt-node-hint">View only</span>
      ) : null}
    </button>
  );
}

export function TaskNode({
  leaf,
  state,
  controls,
  highlight,
  muted,
  hover,
}: {
  leaf: Leaf;
  state: BoardState;
  controls: CardControls;
  highlight: boolean;
  muted: boolean;
  hover: (n: number | null) => void;
}) {
  const card = leaf.card;
  const id = card.number;
  const selected = controls.selected?.has(id);
  const drag = useDraggable({
    id,
    disabled: state.busy !== null || !!controls.selected || card.kind === "pr",
  });
  const lane = laneOf(card);
  const queued = card.kind === "issue" && state.queue.status(id) === "waiting";
  const menu = (x: number, y: number) => {
    if (state.busy === null) controls.menu({ card, x, y });
  };
  return (
    <article
      ref={drag.setNodeRef}
      className="tt-leaf"
      data-number={id}
      data-lane={lane}
      style={{ left: leaf.x, top: leaf.y }}
      data-dragging={drag.isDragging || undefined}
      data-active={highlight || selected || undefined}
      data-muted={(muted && !selected) || undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        menu(e.clientX, e.clientY);
      }}
      onMouseEnter={() => hover(id)}
      onMouseLeave={() => hover(null)}
      onKeyDown={(e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          menu(r.left + 35, r.top + 12);
        }
      }}
      {...drag.listeners}
    >
      <button
        className="tt-leaf-open"
        type="button"
        aria-label={
          (controls.selected ? "Select " : "Open ") +
          (card.kind === "issue" ? "issue" : "pull request") +
          " #" +
          id +
          ", " +
          card.title
        }
        aria-pressed={controls.selected ? !!selected : undefined}
        disabled={state.busy !== null}
        onClick={(e) =>
          controls.selected || e.ctrlKey || e.metaKey
            ? controls.toggle(card)
            : void state.show(card)
        }
        title={"#" + id + " · " + card.title + " · " + laneTitle(lane)}
      >
        <span className="tt-leaf-dot">
          {selected ? (
            <Check size={13} />
          ) : card.kind === "pr" ? (
            <GitPullRequest size={12} />
          ) : null}
        </span>
        <span className="tt-leaf-name" dir="auto">
          {card.title}
        </span>
        <small>
          {queued ? "Pickup · " : ""}#{id}
        </small>
      </button>
      <button
        className="tt-leaf-more"
        title="Card actions"
        aria-label={"Actions for #" + id}
        aria-haspopup="menu"
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          menu(r.right, r.bottom);
        }}
      >
        <MoreHorizontal size={14} />
      </button>
    </article>
  );
}
