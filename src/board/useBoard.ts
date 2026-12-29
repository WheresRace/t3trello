import { useCallback, useEffect, useRef, useState } from "react";
import {
  addAssignee,
  changeOwner,
  changePull,
  describeError,
  moveIssue,
  readCard,
} from "./actions.ts";
import {
  laneOf,
  laneTitle,
  isOpenLane,
  same,
  validMove,
  visibleCards,
  updatePrefix,
  type Card,
  type Detail,
  type GitHub,
  type Issue,
  type Lane,
  type Method,
  type NewIssue,
  type Snapshot,
} from "./model.ts";
import {
  cardsInUpdate,
  editable,
  newUpdate,
  parseUpdate,
  readMembers,
  saveMembers,
  type Member,
  type Update,
} from "./updates.ts";
import { pickupEvent, pickupMessage, type Pickups, type PickupState } from "./pickup.ts";
import { savePlan, withPlan, type Plan } from "./plans.ts";
import type { IssueDetail } from "./model.ts";

type View =
  | { kind: "new" }
  | { kind: "updates" }
  | { kind: "members"; update: Update }
  | { kind: "loading"; card: Card }
  | { kind: "detail"; card: Detail; destination?: Lane };

type Notice = { text: string; error?: boolean };
const empty: Snapshot = { cards: [], updates: [], warnings: [], more: false, viewer: null };

function readSelection(key: string | null) {
  if (!key) return null;
  try {
    const number = Number(localStorage.getItem(key));
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  } catch {
    return null;
  }
}

export function useBoard(
  github: GitHub,
  visible: boolean,
  sample: boolean,
  storageKey: string | null,
  queue: Pickups,
  initialUpdate: number | null = null,
) {
  const [snapshot, setSnapshot] = useState<Snapshot>(empty);
  const [selection, setSelection] = useState(() => readSelection(storageKey) ?? initialUpdate);
  const [update, setUpdate] = useState<Update | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState<number | "new" | "update" | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const pages = useRef(1);
  const reading = useRef<AbortController | null>(null);
  const dialogId = useRef(0);
  const locked = useRef(false);
  // GitHub search may lag a successful detail read, particularly just after a move.
  const confirmed = useRef(new Map<number, { card: Card; until: number }>());

  const refresh = useCallback(
    async (nextPage = false) => {
      if (nextPage) pages.current++;
      reading.current?.abort();
      const reader = new AbortController();
      reading.current = reader;
      setSyncing(true);
      try {
        const [result, tracking] = await Promise.all([
          github.list(pages.current, reader.signal),
          selection === null ? null : github.issue(selection).then(parseUpdate),
        ]);
        if (reader.signal.aborted) return;
        if (tracking) {
          const { extra, failed, more } = await readMembers(
            github,
            tracking,
            result.cards,
            pages.current,
            reader.signal,
          );
          if (reader.signal.aborted) return;
          result.cards.push(...extra);
          result.more ||= more;
          if (failed)
            result.warnings.push(
              "Couldn’t load " + failed + " update card" + (failed === 1 ? "." : "s."),
            );
          if (!result.updates.some((group) => group.number === tracking.number))
            result.updates.unshift(tracking);
        }
        const cards = new Map(result.cards.map((c) => [c.number, c]));
        for (const [number, local] of confirmed.current) {
          const listed = cards.get(number);
          if (Date.now() > local.until || (listed && listed.updatedAt > local.card.updatedAt)) {
            confirmed.current.delete(number);
          } else cards.set(number, local.card);
        }
        setUpdate(tracking);
        setSnapshot({ ...result, cards: visibleCards([...cards.values()]) });
        setSyncedAt(new Date());
        setFailure(null);
      } catch (error) {
        if (!reader.signal.aborted) setFailure(describeError(error));
      } finally {
        if (!reader.signal.aborted) {
          reading.current = null;
          setSyncing(false);
        }
      }
    },
    [github, selection],
  );

  useEffect(() => {
    if (!visible) return;
    const reload = () => {
      if (!document.hidden && !reading.current && !locked.current) void refresh();
    };
    reload();
    if (!sample) document.addEventListener("visibilitychange", reload);
    const timer = sample ? undefined : window.setInterval(reload, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", reload);
      window.clearInterval(timer);
      reading.current?.abort();
      reading.current = null;
    };
  }, [visible, sample, refresh]);

  useEffect(() => {
    if (sample || !visible) return;
    const changed = () => {
      if (locked.current) return;
      confirmed.current.clear();
      void refresh();
    };
    const stored = (event: StorageEvent) => {
      if (event.key?.startsWith("t3trello:pickup:")) changed();
    };
    window.addEventListener(pickupEvent, changed);
    window.addEventListener("storage", stored);
    return () => {
      window.removeEventListener(pickupEvent, changed);
      window.removeEventListener("storage", stored);
    };
  }, [visible, sample, refresh]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const remember = (card: Card) => {
    if (!sample) confirmed.current.set(card.number, { card, until: Date.now() + 30_000 });
    setSnapshot((previous) => ({
      ...previous,
      cards: visibleCards([card, ...previous.cards.filter((item) => item.number !== card.number)]),
    }));
  };

  function close() {
    if (locked.current) return;
    dialogId.current++;
    setView(null);
    setDialogError(null);
  }

  function switchUpdate(number: number | null) {
    if (number === selection) return;
    reading.current?.abort();
    reading.current = null;
    pages.current = 1;
    setSelection(number);
    setUpdate(null);
    setNotice(null);
    setFailure(null);
    setSyncedAt(null);
    if (storageKey) {
      try {
        if (number === null) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, String(number));
      } catch {
        /* Selection stays in memory if storage is unavailable. */
      }
    }
  }

  async function show(card: Card, destination?: Lane) {
    if (locked.current) return;
    const id = ++dialogId.current;
    setDialogError(null);
    setNotice(null);
    setView({ kind: "loading", card });
    try {
      const detail = await readCard(github, card);
      if (id !== dialogId.current) return;
      remember(detail);
      if (detail.kind === "issue" && detail.viewer) {
        setSnapshot((previous) => ({ ...previous, viewer: detail.viewer }));
      }
      setView({
        kind: "detail",
        card: detail,
        ...(destination && validMove(detail, destination) ? { destination } : {}),
      });
    } catch (error) {
      if (id !== dialogId.current) return;
      setDialogError(describeError(error));
    }
  }

  async function write(
    key: number | "new" | "update",
    run: () => Promise<{ card?: Card; message: string; warning?: boolean; select?: number }>,
  ) {
    if (locked.current) return;
    locked.current = true;
    setBusy(key);
    setNotice(null);
    setDialogError(null);
    let switched = false;
    try {
      let { card, message, warning, select } = await run();
      if (
        card?.kind === "issue" &&
        queue.status(card.number) === "waiting" &&
        (laneOf(card) === "todo" || !isOpenLane(laneOf(card)))
      ) {
        try {
          if (!isOpenLane(laneOf(card))) await queue.cancel(card.number);
          else {
            const result = await queue.check(card.number);
            if (result) {
              card = result.issue;
              message = pickupMessage(card.number, result.state, sample);
              warning = result.state === "unlinked";
            }
          }
        } catch (error) {
          warning = true;
          message = describeError(error);
          confirmed.current.delete(card.number);
          card = undefined;
        }
      }
      if (
        card?.kind === "issue" &&
        card.assignees.some((p) => same(p.login, snapshot.viewer)) &&
        queue.assigned.settings() &&
        !warning
      ) {
        try {
          const activities = await queue.assigned.scan();
          const activity = activities.find((item) => item.number === card?.number);
          if (activity) {
            message = (sample ? "Sample · " : "") + "#" + card.number + " · " + activity.message;
            warning = activity.state !== "started";
            card = await github.issue(card.number);
          }
        } catch {
          message += " Pickup will check again when GitHub is available.";
          warning = true;
        }
      }
      if (card) remember(card);
      if (select !== undefined && select !== selection) {
        switched = true;
        switchUpdate(select);
      }
      dialogId.current++;
      setView(null);
      setNotice({ text: message, error: !!warning });
    } catch (error) {
      if (typeof key === "number") confirmed.current.delete(key);
      const text = describeError(error);
      if (view) setDialogError(text);
      else setNotice({ text, error: true });
    } finally {
      locked.current = false;
      setBusy(null);
      if (!switched) void refresh();
    }
  }

  function assign(issue: Issue, release = false) {
    void write(issue.number, async () => {
      const card = await changeOwner(github, issue, release, snapshot.viewer);
      return { card, message: (release ? "Released #" : "Claimed #") + card.number };
    });
  }

  function addMember(issue: Issue, login: string) {
    void write(issue.number, async () => ({
      card: await addAssignee(github, issue, login),
      message: "Assigned #" + issue.number + " to @" + login,
    }));
  }

  function move(card: Card, to: Lane) {
    if (to === laneOf(card)) return;
    if (!validMove(card, to)) {
      setNotice({
        text: "This card can’t move there. Open it to see available actions.",
        error: true,
      });
      return;
    }
    if (!isOpenLane(to) || !isOpenLane(laneOf(card)) || card.kind === "pr") {
      if (view?.kind === "detail" && view.card.number === card.number) {
        setDialogError(null);
        setView({ ...view, destination: to });
      } else void show(card, to);
      return;
    }
    if (card.kind === "issue")
      void write(card.number, async () => ({
        card: await moveIssue(github, card, to),
        message: "#" + card.number + " moved to " + laneTitle(to),
      }));
  }

  function confirm(card: Detail, to: Lane, method?: Method) {
    void write(card.number, async () => {
      const updated =
        card.kind === "pr"
          ? await changePull(github, card, to, method)
          : await moveIssue(github, card, to);
      return {
        card: updated,
        message:
          to === "closed"
            ? "Closed #" +
              card.number +
              (card.kind === "pr"
                ? " without merging"
                : " as " + (updated.kind === "issue" ? updated.state.name : "not planned"))
            : to === "done"
              ? (card.kind === "pr" ? "Merged #" : "Completed #") + card.number
              : (!isOpenLane(laneOf(card))
                  ? "Reopened #" + card.number + " in "
                  : "#" + card.number + " moved to ") + laneTitle(to),
      };
    });
  }

  async function startPickup(card: IssueDetail, expected: PickupState | undefined) {
    try {
      const result = await queue.arm(card, expected);
      return {
        card: result.issue,
        message: pickupMessage(card.number, result.state, sample),
        warning: result.state === "unlinked",
      };
    } catch (error) {
      confirmed.current.delete(card.number);
      return { warning: true, message: "Saved #" + card.number + ". " + describeError(error) };
    }
  }

  function configure(
    card: IssueDetail,
    plan: Plan,
    pickup: boolean,
    expected: PickupState | undefined,
  ) {
    void write(card.number, async () => {
      if (pickup) queue.validate(plan);
      if (
        expected !== queue.status(card.number) ||
        expected === "waiting" ||
        expected === "starting"
      )
        throw new Error("Pickup changed. Review the issue again before saving.");
      const saved = await savePlan(github, card, plan);
      if (pickup) return startPickup(saved, expected);
      return { card: saved, message: "Updated model plan for #" + card.number };
    });
  }
  function stopPickup(card: IssueDetail) {
    void write(card.number, async () => {
      await queue.cancel(card.number);
      return { message: "Pickup disabled for #" + card.number };
    });
  }

  function create(input: NewIssue, plan: Plan, pickup: boolean) {
    void write("new", async () => {
      const fields = { ...input, body: withPlan(input.body, plan) };
      if (pickup) {
        if (fields.assignees.length) throw new Error("Leave this card unclaimed for Pickup.");
        queue.validate(plan);
      }
      if (fields.title.startsWith(updatePrefix))
        throw new Error("Use New update to create a tracking issue.");
      if (selection !== null && (!update || !editable(update)))
        throw new Error("Choose an editable update or All updates.");
      const number = await github.create(fields);
      let linkFailure = "";
      if (update) {
        try {
          setUpdate(
            await saveMembers(github, update, [...update.members, { kind: "issue", number }]),
          );
        } catch (error) {
          linkFailure =
            "Created #" +
            number +
            ". Check its membership in " +
            update.name +
            " from Manage cards. " +
            describeError(error);
        }
      }
      // Never offer a retry on create just because the follow-up read failed.
      try {
        const card = await github.issue(number);
        if (linkFailure) return { card, warning: true, message: linkFailure };
        if (
          fields.assignees.some((login) => !card.assignees.some((p) => same(p.login, login))) ||
          fields.labels.some((name) => !card.labels.some((label) => same(label.name, name)))
        ) {
          return {
            card,
            warning: true,
            message:
              "Created #" +
              number +
              ". Check the card. GitHub didn’t confirm all requested assignees and labels.",
          };
        }
        if (pickup) {
          if (
            !card.viewer ||
            (snapshot.viewer && !same(card.viewer, snapshot.viewer)) ||
            !same(card.viewer, card.author?.login) ||
            card.title !== fields.title ||
            card.body.replace(/\r\n/g, "\n") !== fields.body.replace(/\r\n/g, "\n") ||
            card.assignees.length
          ) {
            return {
              card,
              warning: true,
              message:
                "Created #" + number + ". Verify the new issue and enable Pickup from the card.",
            };
          }
          return startPickup(card, undefined);
        }
        return { card, message: "Created #" + number };
      } catch {
        if (linkFailure) return { warning: true, message: linkFailure };
        return {
          warning: pickup,
          message:
            "Created #" +
            number +
            ". Waiting for GitHub to index it." +
            (pickup ? " Reopen the card to enable Pickup." : ""),
        };
      }
    });
  }

  function createUpdate(name: string) {
    void write("update", async () => {
      const fields = newUpdate(name, snapshot.updates);
      const number = await github.create(fields);
      const created = { number, name: name.trim(), archived: false };
      setSnapshot((previous) => ({ ...previous, updates: [created, ...previous.updates] }));
      return { select: number, message: "Created " + created.name };
    });
  }

  function changeMembers(shown: Update, members: Member[]) {
    void write("update", async () => {
      setUpdate(await saveMembers(github, shown, members));
      return { message: "Saved cards for " + shown.name };
    });
  }

  return {
    ...snapshot,
    cards:
      selection === null ? snapshot.cards : update ? cardsInUpdate(snapshot.cards, update) : [],
    repositoryCards: snapshot.cards,
    selection,
    update,
    canCreate: selection === null || (!!update && editable(update)),
    createUpdate,
    changeMembers,
    chooseUpdate: (number: number | null) => {
      if (locked.current) return;
      close();
      switchUpdate(number);
    },
    browseUpdates: () => {
      setNotice(null);
      setDialogError(null);
      setView({ kind: "updates" });
    },
    manageCards: () => {
      if (update) {
        setNotice(null);
        setDialogError(null);
        setView({ kind: "members", update });
      }
    },
    notice,
    setNotice,
    busy,
    view,
    dialogError,
    syncing,
    syncedAt,
    failure,
    show,
    close,
    move,
    assign,
    queue,
    automatic: queue.assigned.settings(),
    afterLaunch: () => {
      confirmed.current.clear();
      void refresh();
    },
    configure,
    stopPickup,
    sample,
    addMember,
    confirm,
    create,
    refresh,
    start: () => {
      setNotice(null);
      setDialogError(null);
      setView({ kind: "new" });
    },
    back: (card: Detail) => {
      setDialogError(null);
      setView({ kind: "detail", card });
    },
  };
}
export type BoardState = ReturnType<typeof useBoard>;
