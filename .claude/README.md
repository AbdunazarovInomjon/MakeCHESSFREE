# Claude Code design tools for Rookwise

Everything here is scoped to this repository only. Nothing is installed into your global Claude Code setup.

## What's included

- **Taste Skill** (plugin `taste-skill@taste-skill`): high-end web design direction plus browser-based page checkers.
- **21st.dev Magic MCP** (plugin `21st@21st-dev`): search and install React/Tailwind components from 21st.dev, plus its `21st-ui` skill.
- **Web Design Guidelines** (`skills/web-design-guidelines`): Vercel's UI/UX/accessibility review checklist.
- **Image to Code** (`skills/image-to-code`): generate a design image first, then build to match it.
- **Awesome DESIGN.md** (`skills/awesome-design-md`): 80+ DESIGN.md write-ups of well-known sites to borrow a design language from.
- **Playwright CLI** (`skills/playwright-cli`): drive a real browser to check pages.

## One-time setup

1. Open Claude Code in this repo. It asks you to trust the project and to install the two plugins from `settings.json`. Accept both.
2. 21st.dev needs an API key. Get one at https://21st.dev/mcp (free tier available), then export it in the shell you start Claude Code from:
   ```bash
   export API_KEY_21ST=your_key_here
   ```
   Without it the other tools still work; only the 21st MCP fails to connect.
3. The Playwright CLI skill needs the CLI: `npm install -g @playwright/cli@latest` (or use `npx playwright` once Playwright is a dev dependency).

Licenses and upstream commits are listed in `skills/NOTICE.md`.
