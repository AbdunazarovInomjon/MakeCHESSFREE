# Claude Code design tools for Rookwise

Everything here is scoped to this repository only. Nothing is installed into your global Claude Code setup.

## What's included

- **Taste Skill** (plugin `taste-skill@taste-skill`): design direction, ~30 visual effects (god rays, edge glow, prism dispersion, light leaks) to adapt for move animations, motion timing rules, and a checker that shoots an animation's start, middle and end frames.
- **Anime.js** (`skills/animejs`): timelines, staggers and SVG animation, for the brilliant/great/blunder move effects. The `animejs` package (v4) is in `dependencies`.
- **Web Design Guidelines** (`skills/web-design-guidelines`): Vercel's UI/UX/accessibility review checklist, including animation rules (reduced motion, transform/opacity only, interruptible).
- **Playwright CLI** (`skills/playwright-cli`): drive a real browser and record 60 fps video of animations.

## One-time setup

1. Open Claude Code in this repo. It asks you to trust the project and to install the Taste Skill plugin from `settings.json`. Accept.
2. The Playwright CLI skill needs the CLI: `npm install -g @playwright/cli@latest`.

Licenses and upstream commits are listed in `skills/NOTICE.md`.
