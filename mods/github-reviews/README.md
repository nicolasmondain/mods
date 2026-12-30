# GitHub reviews

A page in the left rail of n8n Werk for the pull request reviews you give: read the PR, understand it, check your comments, then send the review.

The list shows open, non-draft PRs created in the last month where your review is requested or already drafted. Reviews you have sent disappear from it.

## Before you start

- [GitHub CLI](https://cli.github.com), signed in with `gh auth login`. The mod reads and writes on GitHub with that account.
- Optional: [Claude Code](https://code.claude.com), signed in, for the analysis.
- Optional: [Adorno](https://github.com/nicolasmondain/adorno). If it has already reviewed a PR on this computer, its analysis, draft comments and final text show up too.

There is no token to enter. To install the mod, follow the [steps in the main README](../../README.md#install-a-mod).

## Use it

Open **GitHub: reviews (given)** in the left rail and pick a PR.

- **Draft to send**: a review is ready for you to check and send. It is a pending review on GitHub, or one that Adorno prepared on this computer since your last review.
- **To review**: your review is requested and nothing is prepared yet.

A PR that requests your review also says how: its row shows **Direct** when it is by name and **via Platform** when it is through your team Platform (**+1** for a second team of yours, **via a team** if GitHub does not say which), and its header spells it out: **Review requested from you directly**, **through Platform**, or both.

To take a PR out of the list, open it and press **Remove from list**. To find it again, choose **Removed** in the status dropdown, open it and press **Put back in list**. **Removed** shows only the removed PRs that would otherwise still be in the list.

To see only some authors, type in **Squad or person**. It suggests the teams and members of your GitHub organizations, and the other authors in the list. A squad keeps the PRs written by its members. You can choose several, and your choices are still there next time.

To read the list from GitHub again, pull it down from its top: drag it with the mouse, or scroll past the top with a trackpad, and let go once the spinner shows. Squads and people are read again with it. Your search and your choices stay.

Each PR has three tabs:

- **PR**: the description, conversation, commits, checks and changed files. Mark a file as **Viewed** to fold it and keep count. The mark goes away when the file changes.
- **Analysis**: what changes for the product, and how the code does it. It runs when you ask for it.
- **Comments**: each comment with its code, to edit, mark as ready or delete, then the final text.

**Ask an agent**, at the top of the PR, opens a thread whose agent already knows why the PR exists, how it works and its risks, from the analyses that exist. It can also read the full description, all the findings and your draft comments, and it gets the diff with `gh`. Each PR keeps its thread: the button becomes **Continue the thread**. The thread opens in the workspace that has a clone of the repo, or in the last one you used.

**Review changes**, in the header of the PR, next to **Ask an agent**, opens the window that sends the review: the decision (comment, approve or request changes), the comments that go out, the final text, and what still prevents the send. **Post to GitHub** sends it right away, and so does `⌘↵` (`Ctrl ↵` outside macOS).

## Review rules

- Comments follow [Conventional Comments](https://conventionalcomments.org), such as `issue (blocking): …`.
- Only blocking comments are posted on the code. The others become a short list in the final text, each cut to its first sentence.
- Every comment must be marked as ready before the review can be sent.
- You cannot approve a PR while a blocking comment remains.
- Sending stops if the PR or your review changed since you opened it.

Pending comments stay visible to you alone until you send the review. **Editing or deleting a comment you already published changes it on GitHub right away.**

## Limits

- It works with github.com only.
- The list reads up to 60 requested PRs and 60 reviewed PRs.
- It reads up to 50 review requests per PR. Past that, only the team GitHub names for you is sure to show.
- A PR you just reviewed stays out of the list for a minute, even if your review is requested again.
- A removed PR stays out of the list until you put it back, even if your review is requested again. It still counts in the 60 PRs read.
- Removing a PR changes nothing on GitHub: your review request and your pending review stay there.
- Squads and people are read once a day, or when you pull the list down to refresh it. If GitHub refuses an organization, the reason shows under the suggestions.
- The analysis skips part of very large diffs, and says so.
- When Adorno analyzes a PR again, its new comments replace the drafts. What you typed in a draft without adding it is dropped, unless the new analysis has that same draft.
- Mermaid diagrams are drawn in the desktop app. Anywhere else, or if a diagram has a mistake, its code shows.
- Tested on macOS with n8n Werk 0.1.115. Windows and Linux are untested.

## Permissions and data

- `ui.slots`: show the page.
- `network`: load the images of a PR from GitHub.
- `workspace.read`: find the workspace that has the code of a PR.
- `threads.create`, `threads.prompt`: open the thread of a PR and give it the summary of the PR.
- `agent.tools`: let the agent of that thread read the PR, its analyses and your drafts. What it reads goes to the model of the thread.

The summary of the PR (title, branches, analyses or start of the description) goes to the model of its thread with each message, even when the agent reads nothing.

The mod also runs `gh` and `claude` on your computer, and reads `~/.adorno` if it exists. It keeps the names, logins and teams of the members of your organizations in its own storage, on your computer, with the files you marked as viewed, the PRs you removed from the list and, for each PR that has a thread, its title, branches and the start of its description. The analysis sends the PR's title, description and diff to Claude through your Claude Code account, and uses its quota or credit. Check that you may do this with private code, and that you may send it to the model of the thread too.

## Tests

```sh
node --test
```

The GitHub mark belongs to GitHub, Inc.
