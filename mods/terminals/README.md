# Terminals

Interactive terminals in the right panel of n8n Werk, one tab per shell.

<img src="screenshot.png" width="520" alt="The Terminals panel with one zsh tab open, showing the output of an echo command">

## Use it

- Open the **Terminals** icon in the right panel, then press **+** to start a shell.
- The shell starts in the folder of the current thread. Threads on the same folder share their terminals.
- Close a tab with its cross, or type `exit`.
- Terminals keep running when you switch to another panel.

To install it, follow the [steps in the main README](../../README.md#install-a-mod).

## Optional: remove the frame

n8n Werk draws a margin and a border around every mod panel. The [n8n-flat-terminals](../../themes/n8n-flat-terminals) theme removes them for this one, and otherwise leaves the n8n theme as it is.

Copy its folder into `~/.n8n-werk/themes`, then pick it in **Settings → Editor**.

## Limits

- It needs the packaged n8n Werk app, because it uses the `node-pty` copy inside it. An app update could break that.
- Quitting n8n Werk or reloading the mod ends the running shells.
- Terminals opened in the main area are not listed here.
- Tested on macOS with n8n Werk 0.1.106. Windows and Linux are untested.

## Permissions

- `ui.slots`: show the panel.
- `threads.events`: find the folder of the current thread.

The shells run as you, with the same access as any other terminal.

## Third-party files

`vendor/` holds xterm.js 6.0.0 and its fit, web-links and unicode11 addons ([MIT](vendor/LICENSE-xterm.txt)), and the Inter font ([OFL 1.1](vendor/LICENSE-inter.txt)).
