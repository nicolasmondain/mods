# mods

Mods and icon packs for [n8n Werk](https://github.com/n8n-io/werk), free to use and adapt.

A mod is a folder with a `mod.json` and a `host.ts`. There is nothing to build or install with npm.

## Mods

| Mod | What it does |
| --- | --- |
| [adorno](mods/adorno) | Follow the runs of [adorno](https://github.com/nicolasmondain/adorno), what they cost and what it remembers. |
| [GitHub automatic reviews](mods/github-reviews) | The reviews you give, prepared by the bot you assign: read, check and send. |
| [Notion Dev](mods/notion-dev-sync) | Give each Notion task assigned to you a project, and open a project's tasks from its board. |
| [Terminals](mods/terminals) | Interactive terminals in the right panel, opened in the folder of the current thread. |
| [Finished conversations](mods/finished-conversations) | A banner above the message box when a conversation no longer waits for anything. |
| [Obsidian](mods/obsidian) | An Obsidian vault in the left rail: its notes, and how they are joined, as a graph or a diagram. |

## Icon packs

| Pack | What it does |
| --- | --- |
| [VSCode Icons](icons/vscode-icons) | File icons from vscode-icons, for the file tree, tabs and search. |

## Install a mod

1. Clone or download this repo.
2. In n8n Werk, go to **Settings → Mods** and pick **Open mods folder** in the menu.
3. Copy the mod's folder (for example `mods/terminals`) into it. Copy it rather than linking it: n8n Werk skips symbolic links.
4. Pick **Rescan folders** in the same menu, and turn the mod on if it is off.

To update a mod, replace its folder with the new version and rescan.

Mods run code on your computer with your own rights. Read a mod before you install it, these included.

## Install an icon pack

1. Clone or download this repo.
2. In n8n Werk, go to **Settings → Editor → Appearance → File icon theme** and click **Add your own** to open the icon themes folder.
3. Copy the pack's folder (for example `icons/vscode-icons`) into it.
4. Go back to n8n Werk and pick the pack.

Icon packs only hold images and a JSON file. They run no code.

## Layout

```text
mods/<id>/        one folder per mod, named after the id in its mod.json
  mod.json        name, icon and permissions
  host.ts         the code n8n Werk runs
  README.md       what it does, how to use it, its limits
icons/<name>/     one folder per icon pack
  theme.json      which icon goes with which file
  README.md       how to use it, its limits, its credits
themes/<name>/    optional themes that go with a mod
```

## Add a mod

1. Create `mods/<id>/` with the files above. The id is lowercase, with dashes.
2. Keep keys and tokens out of the files: declare them as `secrets` in `mod.json`.
3. Put third-party files in `vendor/`, with their licenses.
4. In a page of your own, use the controls of n8n Werk: copy `werk.css` from another mod and follow [AGENTS.md](AGENTS.md).
5. Run `node --test design.test.mjs`.
6. Add a line to the table above.

## Add an icon pack

1. Create `icons/<name>/` with a `theme.json`, its SVG files and a README.
2. Check that the icons' license lets you share them, and include it with the credits.
3. Add a line to the icon packs table.

## License

[MIT](LICENSE). Files in a `vendor/` folder keep their own licenses, included next to them. So do icon packs: see the README of each one.
