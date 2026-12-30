# Obsidian

A page in the left rail of n8n Werk that shows an Obsidian vault: its files, its notes, and how they are joined. It never writes in the vault.

To install the mod, follow the [steps in the main README](../../README.md#install-a-mod).

## Use it

Open **Obsidian** in the left rail. The mod shows the vault open in Obsidian. To show another one, give its folder in **Settings → Mods → Obsidian**.

- **Note**: read a note and follow its links.
- **Graph**: see the vault as a brain, a graph, a chord, matrix, arc or Sankey diagram, or as groups in circles. The latest writes show live.

## Limits

- It lists up to 20,000 notes or folders. A note over 1 MB is listed, but does not open.
- Hidden folders and symbolic links are left out, and images are not shown.
- The notes only come in n8n Werk's own window.
- Tested on macOS with n8n Werk 0.1.114. Windows and Linux are untested.

## Permissions and data

- `ui.slots`: show the page.

The mod reads the Markdown files of the vault on your computer and sends them nowhere. It keeps your display choices in its own storage. Only its page can ask for the notes, not agents or bots. A program that talks to n8n Werk's own local socket still could.

## Tests

```sh
node --test
```

## Credits

The files in `vendor/` keep their own licenses, next to them.
