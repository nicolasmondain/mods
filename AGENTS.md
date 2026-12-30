# Building a mod in this repo

A mod must look like n8n Werk itself. The reference is `docs/design-system.md` and `apps/desktop/src/renderer/src/components/ui/` in [n8n-io/werk](https://github.com/n8n-io/werk).

## Which way to draw

1. Use a declarative view (`render`) when it is enough: n8n Werk draws it with its own components.
2. Otherwise write a page, copy `werk.css` from another mod next to it, and load it **before** the page's own styles.

`werk.css` is needed because the `.werk-*` classes n8n Werk gives to mods differ from the app: other sizes, a badge with round corners, and the menu of the system for a dropdown. Since n8n Werk 0.1.115 the page of a mod also gets the Inter Variable font, the Lucide icons of `<werk-icon>` (160 names), and the tokens `--color-floor-hover`, `--color-focus-ring`, `--shadow-sm` and `--shadow-card-edge`: take them from there, never ship a font file, an icon the kit has, or a copy of their values.

## Controls

| Control | Write |
| --- | --- |
| Button | `<button class="werk-btn">`, plus `werk-btn-primary`, `-ghost`, `-danger` or `-sm` |
| Input, textarea | `<input class="werk-input">`, `<textarea class="werk-textarea">` |
| Dropdown | `<select class="werk-select">` |
| Checkbox | `<input type="checkbox" class="werk-checkbox">` |
| Slider | `<input type="range" class="werk-range">` |
| Tabs | `werk-tabs` around `werk-tab` |
| Badge | `<span class="werk-badge">`, plus `-good`, `-warn` or `-bad` |
| Fold | `<summary class="werk-fold">` |
| Icon | `<werk-icon name="…">` |

## Rules

- Never leave a control with the look of the browser, and never draw again one that is in the table.
- A control Werk has and the table lacks: add it to `werk.css`, after Werk's own component, in every mod at once. The copies must stay the same.
- Take colours, corners and fonts from the variables of n8n Werk (`--color-*`, `--radius-*`, `--font-*`).
- Main buttons are ink. Pink is for the brand and for what is checked.
- A row or an icon button may have its own class, with `--werk-hover` as its hover.

## Before you push

1. Run `node --test design.test.mjs`, and the tests of the mod.
2. Look at the page in n8n Werk, in the light and the dark theme, with each dropdown open.
