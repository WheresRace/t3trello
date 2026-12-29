# T3trello

A shared GitHub board and interactive team graph in the right panel of **T3 Code desktop 0.1.17**. Claim work, plan an update, assign a card to a teammate or start a T3 chat from an issue. Everyone uses the same GitHub repository. No Trello account, separate task server or extra GitHub token is required.

**Unofficial community project.** Independent of T3 Tools, GitHub and Trello. This repository distributes source and a small frontend patch. The build happens on your computer.

**[Manual installation](INSTALL.md#build-it-yourself)** · **[Open the panel](INSTALL.md#open-in-t3-code)** · **[Pickup settings](#pickup)** · **[Rollback](INSTALL.md#undo-or-update)**

![Bubble view showing Update 3 and its issues linked to contributor portraits](docs/bubble.png)

## Install with an agent

Copy this prompt into an agent running on the same computer as your desktop app.

```text
Install T3trello from https://github.com/WheresRace/t3trello for T3 Code desktop.
Check that I have T3 Code 0.1.17, Git, Node.js 24.10+ and npm. Stop and tell
me if the desktop version differs. Clone tag v0.2.0 into a new short path
outside my projects. Review INSTALL.md, scripts and the integration patch
before running code. Run npm ci, npm test, then npm run setup. On Windows
use npm.cmd if needed. Verify index.html is in the final folder printed by
setup and give me its absolute path. Keep my current frontend and running
chats intact. Don't change credentials, enable Pickup, start an agent, or
write to GitHub. Show me how to switch via View → Use Custom Frontend,
open T3trello, and restore the bundled UI.
```

Prefer the terminal? With Git, Node.js 24.10+ and npm installed, use a short checkout path.

```sh
git clone --depth 1 --branch v0.2.0 https://github.com/WheresRace/t3trello.git
cd t3trello
npm ci
npm test
npm run setup
```

Save your work, then choose **View → Use Custom Frontend…** and paste the final directory printed by setup. Tap **Alt** on Windows to reveal the menu. Trust the code only after review. A custom frontend has desktop permissions, and switching reloads the app. [Full instructions and troubleshooting](INSTALL.md).

**Open T3trello** from a thread with the right panel icon or **Ctrl+Alt+B** on Windows. Press **K** in **Open a surface**. If tabs are already open, choose **+ → T3trello**.

## Try the flow

Select **Sample board** in the repository picker. Choose **Update 3**. Switch to **Bubble** and drag an unclaimed issue to a teammate’s portrait. Switch profiles in the footer to see their work. Right-click a task and simulate starting it. The sample keeps all changes in memory until reload and never sends an AI request. To try it outside T3, run `npm run demo` after `npm ci` and open `dist/demo.html`.

## Team workflow

![The same Update 3 in the five-column board](docs/board.png)

- **Choose a repository.** Open the same GitHub project in each teammate’s T3 environment. Everyone needs their own GitHub identity. The account in the footer is the one that will act on GitHub.
- **Plan a release.** Choose **All updates → New update**, name it and use **Manage cards** to add existing issues and PRs. New issues created while viewing that update join it automatically. A card can belong to more than one update. Switch back to All updates to see the repository.
- **Share ownership.** Click **Claim**, use **Add assignee** in the card, or drag an issue to a portrait in **Bubble**. Existing assignees stay on the card. **Release** removes your assignment. **Mine** includes assigned issues, authored PRs and requested reviews.
- **Explore Bubble.** Drag the background to pan, use the zoom controls or scroll with Ctrl/Command to zoom, and drag a portrait to arrange its branch. Click a person to inspect their open work. Shared issues connect to multiple people. The legend filters open work by status. PR nodes show authors and open review tasks.
- **Keep context.** Expand the surface to use the entire window, then return to the side panel. Search by title, number, label or teammate. In a narrow panel, the column names at the bottom are also drop targets.

| Column | GitHub issue | Pull request |
| --- | --- | --- |
| To do | Backlog, Todo or unassigned open work | Plan new work with an issue |
| In progress | In progress, Doing or assigned open work | Draft |
| In review | Review or In review | Open and ready for review |
| Done | Closed as completed | Merged |
| Closed | Not planned, duplicate or another unfinished closure | Closed without merging |

**Done** and **Closed** require confirmation. A PR drop opens a merge review with branch, commit, checks and method. The adapter rechecks permissions and the reviewed commit before requesting a merge. GitHub’s branch rules still apply. Closing an issue leaves its PRs alone. Closing a PR leaves its branch intact. Reopen an unfinished card to resume work. Closed cards are excluded from the completion denominator.

GitHub issue statuses take priority. Repositories with only open and closed states can use `t3:todo`, `t3:in-progress` and `t3:in-review` labels as overrides. The board does not edit GitHub Projects fields.

## Start tasks

Right-click a card or choose **… → Start task**. For several cards, choose **Select**, pick open cards and click **Start tasks**. Review the destination project, model, optional instructions and exact prompt before confirming.

- **One chat** sends the chosen work to a shared lead. Choose a fresh worktree or the selected project checkout.
- **Chat per card** creates separate T3 threads in separate worktrees. The chats can run concurrently. Canceling the remaining launches leaves already-started chats intact.
- The claim checkbox applies to available issues on the source board. It can also move your own To do issues into In progress. A different destination receives the reviewed task descriptions. PRs start as review tasks. Each result reports whether T3 confirmed the chat and GitHub links.

<details>
<summary>View the task launcher</summary>

![Selecting the destination and chat layout for two cards](docs/start-tasks.png)

</details>

### Model plans

In **New card**, choose **Add model**. Set a model, role and instructions for each step. Choose **In order** for handoffs or **In parallel** for independent roles. The first model leads. You can also edit an existing issue’s plan and copy its agent prompt.

Plans are visible in the GitHub issue description. Never put secrets in a card. A free-text model request is useful for handoffs. Launching requires connected T3 models. With several roles the lead receives explicit instructions to delegate and coordinate the requested models. The lead and provider must support delegation. Additional workers are not guaranteed. Use **Chat per card** to create independent T3 chats directly.

## Pickup

Both options are **off by default**. They use the current device and your own T3 model accounts. A real launch can incur costs. The sample only simulates launches.

| Option | How it starts | How to stop it |
| --- | --- | --- |
| **Pickup** on one issue | Review the issue and choose a model. Saving a To do card starts once. Other open cards wait for To do. | Uncheck a waiting Pickup in the card. |
| **Auto-pick up assigned** in the bot menu | Set a project goal, default model, additional allowed models and an hourly limit. Newly assigned issues are screened while T3 is open. | Turn off the rule in the same project. Existing chats continue. |

The assignment rule records existing assignments on enable. It checks for new ones roughly every 20 seconds while the environment is connected, even if the panel is hidden. Eligible issues are open, assigned solely to the selected account, authored by the account or a GitHub assignee candidate, and in To do or In progress. The author check identifies the original issue author. It does not establish who assigned or last edited the issue.

A conservative local filter checks plain-language development requests against the project’s stated topics. It holds suspicious content, out-of-scope work, unavailable models, shared ownership, unapproved model plans and other uncertain cases. The bot menu shows recent decisions. A held issue can be reviewed and started manually. Reassigning the same issue does not generate automatic retries. The hourly limit counts lead chat starts, not delegated work or tokens.

**Safety limits.** Local heuristics can miss malicious instructions and hold legitimate work. The lead receives a separate instruction to assess harm and relevance before using tools. This is an instruction to the model, not an independent security verdict. Automatic starts request a new Git worktree, disable automatic setup scripts, and use approval-required mode. A worktree separates files but does not isolate the computer, network or credentials. Keep approvals enabled, review tool requests carefully, and leave Pickup off on untrusted projects. See [GitHub’s guide to untrusted input](https://docs.github.com/en/actions/concepts/security/script-injections) and [agent approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security).

## Data and sync

- GitHub stores tasks, owners, status and model plans. Each update is one ordinary tracking issue named `[T3trello update] …`. T3trello hides the tracker from work columns. Leave its marked card list intact. Closing the tracker archives the group.
- A visible board refreshes after writes, on return and about once a minute. **Load older cards** fetches more pages. Selected updates can load older members directly. Search and counts use loaded data.
- Assignment and membership writes re-read the latest state and check the result. Concurrent writes on separate devices can still race. Coordinate ownership across teammates and enable automatic Pickup on one device per account and project.
- The frontend uses T3’s existing GitHub and model connections. The device keeps project and update selections, local opt-ins, model routing, issue numbers, safety decisions and recent start times. Clearing local site data removes this state. New assignments on another person’s board cannot enable a rule for you.

## Development

```sh
npm run check
npm test
npm run test:ui
npm run build
npm run check:native
```

The UI suite uses Chromium. Set `CHROMIUM_PATH` if it is not detected. `npm run test:native` is an opt-in Windows smoke test using an isolated T3 Code desktop 0.1.17 server profile, a disposable project and read-only GitHub access. It opens the launch preview without sending model requests. Only sample cards are edited. `npm run package` creates local archives and checksums after building.

The build verifies [T3 Code v0.1.17 at its pinned commit](https://github.com/pingdotgg/t3code/tree/7d83e0cad934e53da313b1e4e410695d9706669d), applies the [integration patch](integration/t3code.patch), copies [the add-on source](src) and builds the web client. The checkout and toolchain stay in `.work`. Generated assets stay in `dist`. This repository includes the [upstream source license](integration/T3-Code-LICENSE.txt). Review the [upstream branding policy](https://github.com/pingdotgg/t3code/blob/7d83e0cad934e53da313b1e4e410695d9706669d/TRADEMARK.md) before distributing custom desktop assets.
