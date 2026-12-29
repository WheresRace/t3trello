# Install T3trello 0.2.1

T3trello is an unofficial custom frontend for **T3 Code desktop 0.1.17**. Each teammate installs it on their own machine and uses their own GitHub sign-in. The board uses GitHub issues and pull requests. You can try the sample without a repository.

## Install with an agent

Copy this into a local coding agent.

```text
Install T3trello from https://github.com/WheresRace/t3trello for T3 Code desktop.
Check that I have T3 Code 0.1.17, Git, Node.js 24.10+ and npm. Stop and tell
me if the desktop version differs. Clone tag v0.2.1 into a new short path
outside my projects. Review INSTALL.md, scripts and the integration patch
before running code. Run npm ci, npm test, then npm run setup. On Windows
use npm.cmd if needed. Verify index.html is in the final folder printed by
setup and give me its absolute path. Keep my current frontend and running
chats intact. Don't change credentials, enable Pickup, start an agent, or
write to GitHub. Show me how to switch via View → Use Custom Frontend,
open T3trello, and restore the bundled UI.
```

## Build it yourself

Start in a short writable path, especially on Windows. The first build downloads the pinned upstream source, dependencies, and project-local Node.js and pnpm tools. Leave a few GB free. No global package install is needed. Inspect the source before running it.

```sh
git clone --depth 1 --branch v0.2.1 https://github.com/WheresRace/t3trello.git
cd t3trello
npm ci
npm test
npm run setup
```

PowerShell can use `npm.cmd` for each npm command. For the offline sample alone run `npm run demo` after `npm ci`, then open `dist/demo.html` in a browser. It makes no network or AI calls.

Setup prints a **folder path**. It contains `index.html` and an assets directory. Each run makes a fresh copy under the user’s local application data directory. On Windows the first copy is usually `%LOCALAPPDATA%\T3trello\v0.2.1\T3trello-0.1.17`. On macOS look in `~/Library/Application Support/T3trello`. On Linux look in `$XDG_DATA_HOME/T3trello` or `~/.local/share/T3trello`. Only Windows has been tested with the packaged desktop app.

## Open in T3 Code

1. Save unsent work. On Windows or Linux tap **Alt** to reveal the menu. Choose **View → Use Custom Frontend…**.
2. Paste the final folder path or choose it with **Browse**. Review [T3’s custom frontend guide](https://t3.codes/docs/custom-frontends). A custom frontend can read conversations, access connected environments and run commands with your desktop permissions. Choose **Trust and Use** only if you trust this code and the folder it lives in. Switching reloads the UI.
3. Open a thread and click the right-panel icon at the upper right. On Windows the default panel toggle is **Ctrl+Alt+B**. Press **K** in **Open a surface**, or use **+ → T3trello** if tabs are already open.
4. Select your GitHub repository in the top bar and check the account in the footer. Try **Sample board** first. Open **Bubble** and drag an issue to a person. Return to **Board** to see the updated assignment.
5. Leave both Pickup options off until you have reviewed the [work and safety settings](README.md#pickup). Real launches use your configured model accounts.

## Undo or update

Use **View → Restore Bundled Frontend** before deleting the selected folder or moving to a different T3 desktop version. Turn off any assigned Pickup rules and uncheck pending card Pickups before switching if you do not want them to resume later. Existing chats and GitHub changes remain.

For an update, select a release that explicitly supports your desktop version and repeat the build in a fresh folder. Switch to the newly printed folder when you are ready. An older build is left intact for rollback.

## Troubleshooting

- **No custom frontend option** — Check your desktop version and the View menu in the installed desktop app.
- **Sample only** — Open a GitHub checkout as a project in the same T3 environment. Check that the normal T3 issue and PR views work there. Each person needs their own GitHub identity for claims.
- **A write was rejected** — Confirm repository permissions and refresh. Check GitHub before retrying a partially confirmed action. A repository that restricts labels may need a maintainer to add `t3:todo`, `t3:in-progress` and `t3:in-review`.
- **No model choices** — Check the selected project and the provider sign-in in T3. Only available connections that support approval-required mode can start work. When several accounts offer the same model, use the model picker to choose one. If an earlier Pickup rule is held after an account change, review its settings and save your new choice.
- **Missing older cards** — Keep the board visible while the first sync finishes. **Refresh** asks for fresh history. Check the footer for a GitHub error or account mismatch. Reopening an update can use locally cached summaries after verifying the account. [Cache contents and limits](README.md#data-and-sync).
- **No chat after assignment** — Check the bot icon for Pickup activity. An old, shared, risky or unrelated request may need a manual start. Verify the GitHub account, model access and worktree support. Check T3 threads before retrying an uncertain launch.
