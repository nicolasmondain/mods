# mods

Mods I build for [n8n Werk](https://github.com/n8n-io/werk), free to use and adapt.

A mod is a folder with a `mod.json` and a `host.ts`. There is nothing to build or install with npm.

## Mods

| Mod | What it does |
| --- | --- |
| [Terminals](mods/terminals) | Interactive terminals in the right panel, opened in the folder of the current thread. |
| [Finished conversations](mods/finished-conversations) | A banner above the message box when a conversation no longer waits for anything. |

## Install a mod

1. Clone or download this repo.
2. In n8n Werk, go to **Settings → Mods** and pick **Open mods folder** in the menu.
3. Copy the mod's folder (for example `mods/terminals`) into it. Copy it rather than linking it: n8n Werk skips symbolic links.
4. Pick **Rescan folders** in the same menu, and turn the mod on if it is off.

To update a mod, replace its folder with the new version and rescan.

Mods run code on your computer with your own rights. Read a mod before you install it, these included.

## Layout

```text
mods/<id>/        one folder per mod, named after the id in its mod.json
  mod.json        name, icon and permissions
  host.ts         the code n8n Werk runs
  README.md       what it does, how to use it, its limits
themes/<name>/    optional themes that go with a mod
```

## Add a mod

1. Create `mods/<id>/` with the files above. The id is lowercase, with dashes.
2. Keep keys and tokens out of the files: declare them as `secrets` in `mod.json`.
3. Put third-party files in `vendor/`, with their licenses.
4. Add a line to the table above.

## License

[MIT](LICENSE). Files in a `vendor/` folder keep their own licenses, included next to them.
