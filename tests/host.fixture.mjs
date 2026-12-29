// The real adapter runs with this in-memory substitute for T3's query and command layer.
// No credentials, checkout, browser, or network access are required.
export const appAtomRegistry = {
  dispatch: () => {
    throw new Error("Unexpected T3 request");
  },
};
export const IssueTrackerKind = { make: (name) => name };
export const AuthOrchestrationOperateScope = "operate";
export const readEnvironmentScope = () => appAtomRegistry.operate !== false;
export const threadEnvironment = {
  startTurn: "thread.start",
  linkIssue: "thread.issue",
  linkPullRequest: "thread.pr",
};
export const newMessageId = () => "message-1";
export const newThreadId = () => "task-chat";
export const environmentServerConfigsAtom = {};
appAtomRegistry.get = () => new Map();
export const sourceControlClients = { parseChangeRequestUrl: () => ({ link: { number: 127 } }) };
export const planThreadPullRequestMutation = ({ reference, threadId }) => ({
  type: "thread.pull-request.link",
  input: { threadId, ...reference },
});
export const issueEnvironment = {
  listPage: "issues.list",
  detail: (request) => ({ name: "issues.detail", request }),
  candidates: (request) => ({ name: "issues.candidates", request }),
  oweDetailRefresh() {},
  create: "issues.create",
  update: "issues.update",
  setState: "issues.setState",
};
export const pullRequestEnvironment = {
  list: (request) => ({ name: "pulls.list", request }),
  detail: (request) => ({ name: "pulls.detail", request }),
  reviewerCandidates: (request) => ({ name: "pulls.reviewerCandidates", request }),
  reviewerSearch: (request) => ({ name: "pulls.reviewerSearch", request }),
  requestReviewers: "pulls.requestReviewers",
  runAction: "pulls.runAction",
};
export const runAtomCommand = (registry, name, request, options) =>
  registry.dispatch(name, request, options);
export const executeAtomQuery = (registry, atom, options) =>
  registry.dispatch(atom.name, atom.request, options);
export const squashAtomCommandFailure = (result) => result.error;
export const readableFailure = (error) => error.message;
export const refreshIssueLists = () => {};
export const pullRequestHostAnswer = (atom) => atom;
export const pullRequestChecksState = (checks) =>
  checks.some((check) => check.status === "pending") ? "pending" : "passing";
export const useRightPanelStore = {
  getState: () => {
    throw new Error("Unexpected panel request");
  },
};
