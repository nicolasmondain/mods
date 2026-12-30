# adorno

A page in the left rail of n8n Werk for [adorno](https://github.com/nicolasmondain/adorno): follow its runs, what they cost and what it remembers.

It is adorno's own viewer, the one `bin/kit serve` shows in a browser. The mod starts that server and stops it with n8n Werk. Nothing is copied: the page comes from your adorno clone.

## Before you start

- A clone of [adorno](https://github.com/nicolasmondain/adorno), installed with `bin/kit install --global`. That command records where the clone is, and the mod reads it there.
- [uv](https://docs.astral.sh/uv/), which runs `bin/kit`. The first start can take up to a minute, the time for uv to set up Python.

There is nothing to set. To install the mod, follow the [steps in the main README](../../README.md#install-a-mod).

## Use it

Open **adorno** in the left rail.

- **Runs**: what ran today and before, what waits for you and what was spent. Open a run to see which agent did what, with which model.
- **Memory**: the rules of your profile and repositories, and how often they are used.
- **Skills**: the skills adorno imports, and whether each is up to date.

If the viewer cannot start, the page says why and shows a **Retry** button.

## Limits

- macOS only: opening a link and copying a text use macOS commands.
- It reuses an adorno server that already runs on port 8765, and leaves it running. If another program holds that port, it takes a free one.
- If n8n Werk crashes, the server it started keeps running. The next start reuses it, but no longer stops it.
- After an update of your adorno clone, turn the mod off and on to load the new version.
- Only links to GitHub open in your browser.
- Tested with n8n Werk 0.1.111.

## Permissions and data

- `ui.slots`: show the page.

To start, the mod runs two commands on your computer, with your own rights:

- your login shell, to find the `PATH` that leads to uv;
- `bin/kit serve` from your clone. That server listens on `127.0.0.1` only and changes nothing.

The server reads your run journals, the files your agents wrote in `.agent-run` folders, your profile and your memory, so the page shows private data. Check what is on screen before you share it.
