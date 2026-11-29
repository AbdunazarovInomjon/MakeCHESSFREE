---
name: awesome-design-md
description: Library of ready-made DESIGN.md design-system write-ups (colors, type, spacing, components, tone) taken from well-known product websites. Use when asked to make the UI "look like" a known product, to pick a visual direction or design language, or to write a DESIGN.md for this project.
---

# Awesome DESIGN.md

`designs/` holds one DESIGN.md per site (for example `designs/linear.app.md`,
`designs/stripe.md`, `designs/apple.md`). Each one describes that site's visual
language: palette and tokens, typography, spacing, components, motion and voice.

## How to use

1. List `designs/` and pick the one or two files closest to what the user wants.
   If the user did not name one, suggest two or three that fit Rookwise (a
   calm, focused, game-review app) and ask, or pick the best fit and say why.
2. Read the chosen file fully before writing any UI code.
3. Borrow the design *principles* (hierarchy, rhythm, spacing scale, type
   pairing, restraint with color). Do not copy another company's logo, brand
   name, trademarked assets or exact brand colors into Rookwise.
4. When the user settles on a direction, write it into a `DESIGN.md` at the
   repo root adapted to Rookwise, so later work stays consistent.

## Source

Copied from https://github.com/VoltAgent/awesome-design-md at commit
`fcc70284932276d085f01ef9f83edde90b1258cb` (MIT, see `LICENSE`). Only the
`DESIGN.md` files were copied, renamed to `designs/<site>.md`.
