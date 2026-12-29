import { useDraggable } from "@dnd-kit/core";
import {
  Check,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
  Clock3,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  LoaderCircle,
  MessageSquare,
  MoreHorizontal,
  Square,
  SquareCheck,
  UserPlus,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import type { CardControls } from "./CardMenu";
import {
  isStatus,
  isOpenLane,
  laneOf,
  myPriority,
  same,
  type Card,
  type Issue,
  type Label,
  type Person,
  type Pull,
} from "./model.ts";

const colors = ["#83b6f9", "#c9a3fb", "#70d6bf", "#eea979", "#f89ab1", "#a3b8ff", "#e4c86f"];

export function Avatar({ person }: { person: Person }) {
  const [failed, setFailed] = useState(false);
  const code = Array.from(person.login).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 0);
  const url = person.avatarUrl;
  return (
    <span
      className="tt-avatar"
      title={"@" + person.login}
      aria-label={"@" + person.login}
      style={{ "--avatar": colors[Math.abs(code) % colors.length] } as CSSProperties}
    >
      {!failed && url && /^https:\/\/avatars(?:\d+)?\.githubusercontent\.com\//i.test(url) ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        person.login.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

export function Avatars({ people, max = 3 }: { people: readonly Person[]; max?: number }) {
  return (
    <span className="tt-stack">
      {people.slice(0, max).map((person) => (
        <Avatar person={person} key={person.login} />
      ))}
      {people.length > max && <span className="tt-avatar tt-more">+{people.length - max}</span>}
    </span>
  );
}

export function Tag({ label }: { label: Label }) {
  const color = label.color?.replace(/^#/, "");
  const ink = color && /^[a-f0-9]{6}$/i.test(color) ? "#" + color : "#8a99af";
  return (
    <span className="tt-tag" style={{ "--tag": ink } as CSSProperties} title={label.name}>
      {label.name}
    </span>
  );
}

export function KindIcon({ card }: { card: Card }) {
  const lane = laneOf(card);
  const [Icon, kind] =
    card.kind === "issue"
      ? ([
          lane === "closed" ? CircleX : lane === "done" ? CircleCheck : CircleDot,
          "Issue",
        ] as const)
      : card.state === "merged"
        ? ([GitMerge, "Merged pull request"] as const)
        : card.state === "closed"
          ? ([GitPullRequestClosed, "Closed pull request"] as const)
          : card.draft
            ? ([GitPullRequestDraft, "Draft pull request"] as const)
            : ([GitPullRequest, "Pull request"] as const);
  return (
    <span className="tt-number" title={kind + " #" + card.number}>
      <Icon size={13} className={card.kind === "pr" ? "tt-pr-icon" : ""} />
      <span>#{card.number}</span>
    </span>
  );
}

export function ClosedStatus({ card }: { card: Card }) {
  const Icon = card.kind === "pr" ? GitPullRequestClosed : CircleX;
  return (
    <span className="tt-pull tt-red">
      <Icon />
      {card.kind === "pr" ? "Unmerged" : card.state.name}
    </span>
  );
}

export function PullStatus({ card }: { card: Pull }) {
  if (card.state === "merged")
    return (
      <span className="tt-pull tt-merged">
        <GitMerge />
        Merged
      </span>
    );
  if (card.draft)
    return (
      <span className="tt-pull">
        <CircleDashed />
        Draft
      </span>
    );
  if (card.mergeability === "conflicting")
    return (
      <span className="tt-pull tt-red">
        <CircleAlert />
        Conflicts
      </span>
    );
  if (card.checks === "failing")
    return (
      <span className="tt-pull tt-red">
        <CircleX />
        Checks failed
      </span>
    );
  if (card.review === "changes-requested")
    return (
      <span className="tt-pull tt-red">
        <CircleAlert />
        Changes requested
      </span>
    );
  if (card.checks === "pending")
    return (
      <span className="tt-pull tt-amber">
        <Clock3 />
        Checks running
      </span>
    );
  if (card.requested)
    return (
      <span className="tt-pull tt-amber">
        <MessageSquare />
        Your review
      </span>
    );
  if (card.review === "review-required")
    return (
      <span className="tt-pull tt-amber">
        <Clock3 />
        Needs review
      </span>
    );
  if (card.review === "approved")
    return (
      <span className="tt-pull tt-green">
        <CheckCheck />
        Approved
      </span>
    );
  if (card.checks === "passing")
    return (
      <span className="tt-pull tt-green">
        <Check />
        Checks passed
      </span>
    );
  return (
    <span className="tt-pull">
      <GitPullRequest />
      Pull request
    </span>
  );
}

type CardProps = {
  card: Card;
  controls: CardControls;
  pickup?: import("./pickup.ts").PickupState | undefined;
  viewer: string | null;
  busy: boolean;
  disabled: boolean;
  open: (card: Card) => void;
  claim: (issue: Issue) => void;
};

function Face({ card, viewer, busy, disabled, open, claim, pickup, controls }: CardProps) {
  const labels = card.labels.filter((l) => !isStatus(l));
  const people = card.kind === "issue" ? card.assignees : card.author ? [card.author] : [];
  const mine = people.some((p) => same(p.login, viewer));
  const canClaim = card.kind === "issue" && !people.length && card.state.category === "open";
  const selecting = !!controls.selected;
  const picked = controls.selected?.has(card.number);
  const Marker = picked ? SquareCheck : Square;
  return (
    <>
      <button
        type="button"
        className="tt-card-open"
        disabled={disabled || (selecting && !isOpenLane(laneOf(card)))}
        aria-pressed={selecting ? !!picked : undefined}
        aria-label={
          (selecting ? "Select " : "Open ") +
          (card.kind === "issue" ? "issue" : "pull request") +
          " #" +
          card.number +
          ", " +
          card.title
        }
        onClick={(e) => (selecting || e.ctrlKey || e.metaKey ? controls.toggle(card) : open(card))}
      >
        {labels.length > 0 && (
          <span className="tt-tags">
            {labels.slice(0, 2).map((tag) => (
              <Tag key={tag.name} label={tag} />
            ))}
            {labels.length > 2 && <span className="tt-extra">+{labels.length - 2}</span>}
          </span>
        )}
        {laneOf(card) === "closed" ? (
          <ClosedStatus card={card} />
        ) : (
          card.kind === "pr" && <PullStatus card={card} />
        )}
        <span dir="auto" className="tt-card-title">
          {card.title}
        </span>
        {pickup && (
          <span className="tt-run-status" data-status={pickup}>
            {
              {
                waiting: "Pickup queued",
                starting: "Starting Pickup",
                started: "Picked up",
                unlinked: "Picked up · link needed",
                blocked: "Pickup stopped",
              }[pickup]
            }
          </span>
        )}
        {card.kind === "pr" && (
          <span className="tt-branch" title={card.head + " → " + card.base}>
            {card.head}
          </span>
        )}
      </button>
      <div className="tt-card-foot">
        <KindIcon card={card} />
        {card.kind === "issue" && card.commentCount > 0 && (
          <span className="tt-comments" title={card.commentCount + " comments"}>
            <MessageSquare size={11} />
            {card.commentCount}
          </span>
        )}
        <span className="tt-grow" />
        {busy ? (
          <LoaderCircle className="tt-spin" aria-label="Saving" size={15} />
        ) : people.length > 0 ? (
          <span
            className="tt-owner"
            title={
              (card.kind === "pr" ? "Author " : "Assigned to ") +
              people.map((p) => "@" + p.login).join(", ")
            }
          >
            {(people.length === 1 || mine) && (
              <span className={mine ? "tt-you" : "tt-owner-name"}>
                {mine ? "You" : "@" + people[0]!.login}
              </span>
            )}
            <Avatars people={people} max={2} />
          </span>
        ) : null}
      </div>
      {isOpenLane(laneOf(card)) && !selecting && (
        <div
          className="tt-ownership"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={disabled}
            className="tt-assign"
            aria-label={(card.kind === "issue" ? "Assign #" : "Request review for #") + card.number}
            title={card.kind === "issue" ? "Assign to a teammate" : "Request a GitHub review"}
            onClick={() => controls.assign(card)}
          >
            <UserPlus size={13} />
            {card.kind === "issue" ? "Assign" : "Request review"}
          </button>
          {card.kind === "pr" && card.draft && card.requested && (
            <span className="tt-review-you">Your review</span>
          )}
          {canClaim && (
            <button
              type="button"
              className="tt-claim"
              disabled={disabled}
              onClick={() => claim(card)}
              title={viewer ? "Claim as @" + viewer : "Assign yourself on GitHub"}
              aria-label={"Claim #" + card.number}
            >
              Claim
            </button>
          )}
        </div>
      )}
      {selecting ? (
        <span className="tt-select-mark">
          <Marker size={16} />
        </span>
      ) : (
        <button
          className="tt-card-actions"
          aria-label={"Actions for #" + card.number}
          title="Card actions"
          aria-haspopup="menu"
          disabled={disabled}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            const bounds = e.currentTarget.getBoundingClientRect();
            controls.menu({ card, x: bounds.right, y: bounds.bottom });
          }}
        >
          <MoreHorizontal size={15} />
        </button>
      )}
    </>
  );
}

export function BoardCard(props: CardProps) {
  const { card, disabled, controls } = props;
  const drag = useDraggable({
    id: card.number,
    disabled: disabled || !!controls.selected || (card.kind === "pr" && laneOf(card) === "done"),
  });
  return (
    <article
      ref={drag.setNodeRef}
      className="tt-card"
      data-number={card.number}
      data-mine={myPriority(card, props.viewer) || undefined}
      data-dragging={drag.isDragging || undefined}
      aria-busy={props.busy}
      data-selected={controls.selected?.has(card.number)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) controls.menu({ card, x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          if (!disabled) controls.menu({ card, x: r.left + 10, y: r.top + 12 });
        }
      }}
      {...drag.listeners}
    >
      <Face {...props} />
    </article>
  );
}

export function FloatingCard({ card }: { card: Card }) {
  return (
    <article className="tt-card tt-floating" aria-hidden="true">
      <KindIcon card={card} />
      <div className="tt-card-title">{card.title}</div>
    </article>
  );
}
