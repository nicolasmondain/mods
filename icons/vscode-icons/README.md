# VSCode Icons

The [vscode-icons](https://github.com/vscode-icons/vscode-icons) file icons, packaged as a file icon theme for n8n Werk.

<p>
  <img src="i/file_type_typescript.svg" width="32" alt="TypeScript">
  <img src="i/file_type_reactts.svg" width="32" alt="React">
  <img src="i/file_type_js.svg" width="32" alt="JavaScript">
  <img src="i/file_type_json.svg" width="32" alt="JSON">
  <img src="i/file_type_markdown.svg" width="32" alt="Markdown">
  <img src="i/file_type_python.svg" width="32" alt="Python">
  <img src="i/file_type_go.svg" width="32" alt="Go">
  <img src="i/file_type_rust.svg" width="32" alt="Rust">
  <img src="i/file_type_css.svg" width="32" alt="CSS">
  <img src="i/file_type_yaml.svg" width="32" alt="YAML">
  <img src="i/file_type_docker.svg" width="32" alt="Docker">
  <img src="i/file_type_npm.svg" width="32" alt="npm">
  <img src="i/default_folder.svg" width="32" alt="Folder">
</p>

## Use it

1. Clone or download this repo.
2. In n8n Werk, go to **Settings → Editor → Appearance → File icon theme** and click **Add your own**. It opens `~/.n8n-werk/icon-themes`.
3. Copy this folder (`icons/vscode-icons`) into it.
4. Go back to n8n Werk and pick **VSCode Icons**.

If it is not in the list, switch to another app and back: n8n Werk reads the folder again.

To go back to the built-in icons, pick the default theme in the same place.

## Change an icon

`theme.json` links file names and extensions to the SVG files in `i/`. To change one, edit its line:

```json
"fileExtensions": {
  "ts": "i/file_type_typescript.svg"
}
```

n8n Werk skips an SVG over 64 KB, or one that contains scripts, embedded images or `<use>` tags. It ignores the whole pack if `theme.json` is over 64 KB. This one is close to that limit, so remove lines before you add many.

## Limits

- It has 292 icons, not the full set, to fit n8n Werk's size limits. Other files get the generic icon.
- All folders look the same: n8n Werk has no icons per folder name.
- PDF files use the set's second PDF icon, and Cargo files use the Rust icon, because n8n Werk rejects the original ones.
- It is a copy of version 12.19.0 and does not update by itself.

## Credits and licenses

The icons are by the [vscode-icons](https://github.com/vscode-icons/vscode-icons) team, under [CC BY-SA 4.0](LICENSE.txt). The SVG files are unchanged. This pack only selects some of them.

`theme.json` is adapted from the extension's own file mapping, under [MIT](LICENSE-mapping.txt).

Brand logos belong to their owners and keep their own licenses.
