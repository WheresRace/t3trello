import {
  isStatus,
  isOpenLane,
  issueDestination,
  issueLane,
  laneOf,
  mergeBlocker,
  same,
  statusLabels,
  validMove,
  type Card,
  type Detail,
  type GitHub,
  type Issue,
  type IssueDetail,
  type IssueFields,
  type Lane,
  type Method,
  type OpenLane,
  type PullDetail,
  type PullAction,
  type Reviewer,
} from "./model.ts";

export const describeError = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : "GitHub couldn’t complete this action. Refresh and try again.";

export function readCard(github: GitHub, card: Card, signal?: AbortSignal): Promise<Detail> {
  return card.kind === "issue"
    ? github.issue(card.number, signal)
    : github.pull(card.number, signal);
}

function members(issue: Issue) {
  return issue.assignees
    .map((p) => p.login.toLowerCase())
    .sort()
    .join(",");
}

function checkCurrent(shown: Card, fresh: Card) {
  if (
    shown.kind !== fresh.kind ||
    shown.number !== fresh.number ||
    shown.url !== fresh.url ||
    laneOf(shown) !== laneOf(fresh) ||
    shown.title !== fresh.title ||
    (shown.kind === "issue" &&
      fresh.kind === "issue" &&
      (members(shown) !== members(fresh) ||
        shown.state.name !== fresh.state.name ||
        shown.state.closeReason !== fresh.state.closeReason))
  ) {
    throw new Error("A teammate changed this card. Refresh the board before trying again.");
  }
}

// Only add one explicitly confirmed reviewer. Existing requests and PR authors are untouched.
export async function requestReviewer(github: GitHub, shown: PullDetail, selected: Reviewer) {
  const latest = await github.pull(shown.number);
  checkCurrent(shown, latest);
  if (
    latest.state !== "open" ||
    latest.sha !== shown.sha ||
    shown.reviewerAccess.viewer !== latest.reviewerAccess.viewer
  )
    throw Error("This PR or GitHub account changed. Check it before requesting a review.");
  if (!latest.reviewerAccess.allowed)
    throw Error("Your GitHub account can’t request a review on this PR.");
  if (selected.kind === "user" && same(selected.login, latest.author?.login))
    throw Error("Choose a reviewer other than the PR author.");
  let list = await github.reviewers(latest.number);
  const match = (r: Reviewer) =>
    r.id === selected.id && r.kind === selected.kind && same(r.login, selected.login);
  if (list.truncated && latest.reviewerAccess.search && !list.candidates.some(match))
    list = await github.reviewers(latest.number, selected.login);
  const candidate = list.candidates.find(match);
  if (!candidate) throw Error("That reviewer is no longer available. Reopen the picker.");
  if (candidate.isRequested)
    throw Error("A review has already been requested from @" + candidate.login + ".");
  await github.requestReview(latest.number, candidate);
}

function fallbackLabels(issue: Issue, to: OpenLane, assigned: boolean) {
  const labels = issue.labels.filter((label) => !isStatus(label)).map((label) => label.name);
  // Repositories without planning statuses need no extra label for the default lanes.
  if (to !== (assigned ? "doing" : "todo")) labels.push(statusLabels[to]);
  return labels;
}

function missingStatus(issue: IssueDetail, to: OpenLane) {
  return (
    !issueDestination(issue.states, to) &&
    issue.states.some((s) => s.category === "open" && !same(s.name, "open"))
  );
}

function requireAccess(allowed: boolean, action: string) {
  if (!allowed) throw new Error("Your GitHub account can’t " + action + " in this repository.");
}

async function writeFields(github: GitHub, issue: IssueDetail, fields: IssueFields) {
  if (fields.assignees) requireAccess(issue.access.assign, "change assignees");
  if (fields.labels) requireAccess(issue.access.label, "change labels");
  if ((fields.labels?.length ?? 0) > 50)
    throw new Error("This issue has too many labels to update safely.");
  await github.update(issue.number, fields);
  return github.issue(issue.number);
}

export async function changeOwner(
  github: GitHub,
  shown: Issue,
  release: boolean,
  expectedViewer?: string | null,
) {
  const issue = await github.issue(shown.number);
  const viewer = issue.viewer;
  if (!viewer) throw new Error("GitHub couldn’t verify who you are. Check your sign-in.");
  if (expectedViewer && !same(expectedViewer, viewer))
    throw new Error("The signed-in GitHub account changed. Refresh before claiming this card.");
  if (issue.state.category !== "open") throw new Error("This issue is already closed.");
  if (!release && issue.assignees.length) {
    throw new Error(
      "Already claimed by " + issue.assignees.map((p) => "@" + p.login).join(", ") + ".",
    );
  }
  checkCurrent(shown, issue);
  if (release && !issue.assignees.some((p) => same(p.login, viewer))) {
    throw new Error("You can only release your own assignment.");
  }
  const assignees = release
    ? issue.assignees.filter((p) => !same(p.login, viewer)).map((p) => p.login)
    : [viewer];
  const fields: IssueFields = { assignees };
  const start = !release && issueLane(issue) === "todo";
  const destination = issueDestination(issue.states, "doing");
  if (start && !destination && !missingStatus(issue, "doing") && issue.labels.some(isStatus)) {
    fields.labels = fallbackLabels(issue, "doing", true);
  }
  let current = await writeFields(github, issue, fields);
  if (current.assignees.some((p) => same(p.login, viewer)) === release) {
    throw new Error("GitHub didn’t confirm the assignment. Refresh to see the current owner.");
  }
  // GitHub can advance the status on assignment. Never override a teammate's subsequent move.
  if (start && destination && issueLane(current) === "todo" && current.access.move) {
    try {
      await github.setState(issue.number, destination.name);
      current = await github.issue(issue.number);
    } catch (error) {
      throw new Error("Claimed, but the status couldn’t be confirmed. " + describeError(error));
    }
    if (!current.assignees.some((person) => same(person.login, viewer))) {
      throw new Error("The assignee changed during the move. Check who owns this issue now.");
    }
  }
  return current;
}

/** Add a teammate without sending a stale copy of the board's assignee list. */
export async function addAssignee(github: GitHub, shown: Issue, login: string) {
  const issue = await github.issue(shown.number);
  checkCurrent(shown, issue);
  if (issue.state.category !== "open") throw new Error("This issue is already closed.");
  if (issue.assignees.some((p) => same(p.login, login))) return issue;
  if (!login || issue.assignees.length >= 10)
    throw new Error("Choose an available teammate. GitHub allows up to ten assignees.");
  const current = await writeFields(github, issue, {
    assignees: [...issue.assignees.map((p) => p.login), login],
  });
  if (!current.assignees.some((p) => same(p.login, login))) {
    throw new Error("GitHub didn’t confirm this assignee. Check repository access.");
  }
  if (
    issue.assignees.some(
      (previous) => !current.assignees.some((p) => same(p.login, previous.login)),
    )
  ) {
    throw new Error("The owner list changed while assigning. Refresh to check the current team.");
  }
  return current;
}

export async function moveIssue(github: GitHub, shown: Issue, to: Lane) {
  const issue = await github.issue(shown.number);
  checkCurrent(shown, issue);
  if (issueLane(issue) === to) return issue;
  if (!validMove(issue, to)) {
    throw new Error("Reopen this issue before changing why it was closed.");
  }
  const destination = issueDestination(issue.states, to);
  if (destination) {
    requireAccess(issue.access.move, "change this issue’s status");
    await github.setState(issue.number, destination.name);
  } else {
    if (to === "closed")
      throw new Error(
        "This repository has no Not planned status. Open the issue to choose a reason.",
      );
    if (to === "done")
      throw new Error("This repository has no completed status. Open the issue to choose one.");
    if (missingStatus(issue, to))
      throw new Error("Choose a status in the issue. This repository uses a custom workflow.");
    if (issue.state.category === "closed") {
      const open = issue.states.find((s) => s.category === "open");
      if (!open) throw new Error("GitHub didn’t offer a reopen action.");
      requireAccess(issue.access.move, "reopen this issue");
      await github.setState(issue.number, open.name);
    }
    const fresh = issue.state.category === "closed" ? await github.issue(issue.number) : issue;
    if (fresh.state.category === "closed")
      throw new Error("GitHub didn’t confirm reopening this issue.");
    if (issueLane(fresh) !== to) {
      const labels = fallbackLabels(fresh, to, fresh.assignees.length > 0);
      requireAccess(fresh.access.label, "change labels");
      if (labels.length > 50) throw new Error("This issue has too many labels to update safely.");
      await github.update(fresh.number, { labels });
    }
  }
  const current = await github.issue(issue.number);
  if (issueLane(current) !== to || (to === "closed" && current.state.name !== destination?.name)) {
    throw new Error(
      "GitHub reported a different status. Check the latest card before moving it again.",
    );
  }
  return current;
}

export function pullAction(pull: PullDetail, to: Lane): PullAction["action"] | null {
  if (!validMove(pull, to)) return null;
  if (pull.state === "closed") return "reopen";
  if (to === "closed") return "close";
  if (to === "done") return "merge";
  if (to === "review") return "ready";
  if (to === "doing") return "draft";
  return null;
}

export function moveBlocker(card: Detail, to: Lane): string | null {
  if (!validMove(card, to)) return "This card can’t move there. Check its current status.";
  if (card.kind === "issue") {
    if (!card.access.move) return "You don’t have permission to change this status.";
    if (!isOpenLane(to) && !issueDestination(card.states, to)) {
      return (
        "This repository has no " +
        (to === "closed" ? "Not planned" : "completed") +
        " status. Open the issue to choose a reason."
      );
    }
    return null;
  }
  const action = pullAction(card, to);
  if (action === "merge") return mergeBlocker(card);
  if (!action || !card.allowed.includes(action))
    return "GitHub doesn’t allow this change for your account.";
  if (action === "close" && card.queued)
    return "Remove this pull request from automatic merging or the merge queue before closing it.";
  return null;
}

// Only called from a confirmed dialog. Never infer a merge from dropping a card.
export async function changePull(github: GitHub, reviewed: PullDetail, to: Lane, method?: Method) {
  const action = pullAction(reviewed, to);
  const blocker = moveBlocker(reviewed, to);
  if (blocker || !action) throw new Error(blocker ?? "Choose a valid destination.");
  const current = await github.pull(reviewed.number);
  checkCurrent(reviewed, current);
  const reason = moveBlocker(current, to);
  if (reason || pullAction(current, to) !== action)
    throw new Error(reason ?? "The requested action changed. Review it again.");
  if (
    current.sha !== reviewed.sha ||
    current.base !== reviewed.base ||
    current.head !== reviewed.head
  ) {
    throw new Error("The commit or branch changed. Review the latest version before continuing.");
  }
  if (action === "merge") {
    if (!current.sha) throw new Error("Cannot verify the latest commit.");
    if (!method || !current.methods.includes(method))
      throw new Error("Select an available merge method.");
    await github.act(current.number, { action, method, sha: current.sha, base: current.base });
  } else {
    await github.act(current.number, { action });
  }
  const result = await github.pull(current.number);
  const expectedState = action === "merge" ? "merged" : action === "close" ? "closed" : "open";
  if (result.state !== expectedState || laneOf(result) !== to) {
    throw new Error("GitHub hasn’t confirmed the change yet. Refresh to check its status.");
  }
  return result;
}
