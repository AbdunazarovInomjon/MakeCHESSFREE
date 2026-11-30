# Rookwise

An open-source chess game review app. Import your games from Chess.com or Lichess, let Stockfish review every move, and ask an AI coach to explain what happened in plain language.

## Features

- **Board**: drag-and-drop or click-to-move, legal-move hints, sliding piece animations, promotion picker, board flip, four board themes, keyboard navigation (← → ↑ ↓, `f` to flip).
- **Stockfish 19 in the browser**: live evaluation bar, top three engine lines, and a best-move arrow. Runs locally as WebAssembly; nothing is sent to a server.
- **Game review**: every move is classified as Brilliant, Great, Best, Excellent, Good, Forced, Inaccuracy, Mistake, Miss or Blunder, with per-player accuracy, a clickable evaluation graph, and a "better was…" arrow on weaker moves.
- **Move animations**: sparkle burst for brilliant moves, ring pulse for great moves, board shake and crack for blunders, and a full checkmate sequence (the mated king topples, the winning king glows, confetti and a banner). Sounds are synthesized in the browser. All effects respect `prefers-reduced-motion`.
- **Import games** through the official public APIs: Chess.com (`api.chess.com/pub/player/{user}/games/archives`, browse month by month) and Lichess (`lichess.org/api/games/user/{user}`). You can also paste any PGN.
- **AI teacher ("Coach Rook")**: explains the selected move using the engine's data, summarizes the game's key lessons, and answers free questions about the position. Uses the Claude API (default model `claude-opus-5-5`).
- **Accounts and a home page**: sign up with email and password, then save your Chess.com, Lichess or PGN player names. Only the usernames are stored; games are fetched from the sites when you pick one to analyse.
- **Player report per account**: every game you review is summarised (accuracy by phase, quiet vs sharp positions, missed and allowed tactics, conversion of winning positions, results and accuracy per opening, biggest mistakes). The report page shows these stats with improvement tips, and Coach Rook can write a personal training plan from them.
- **Explore variations**: play your own moves from any position. The engine follows along, and "Back to game" returns to the original game.

## Getting started

Requires Node.js 20 or newer.

```bash
npm install          # also copies the Stockfish engine into public/engine
cp .env.example .env # then put your Anthropic API key in .env (only needed for the AI teacher)
npm run dev          # app on http://localhost:5173, API on :8787
```

Production:

```bash
npm run build
npm start            # serves the built app and the API on http://localhost:8787
```

### Put it online (Render)

The repo includes a `render.yaml`, so Render can host the whole app (website, engine and AI coach) as one public site that works on any device:

1. Sign in at [render.com](https://render.com) with GitHub.
2. Click **New → Blueprint** and pick this repository.
3. When asked, paste your `GEMINI_API_KEY` (free at [aistudio.google.com](https://aistudio.google.com/apikey)) or an `ANTHROPIC_API_KEY`. It stays on the server and never reaches visitors' browsers.
4. Click **Apply**. After a few minutes the site is live at `https://rookwise-xxxx.onrender.com`.

#### Database for accounts

Accounts, saved usernames and review stats need a Postgres database (`DATABASE_URL`). A Blueprint deploy creates one (`rookwise-db`) and connects it for you. If you created the web service by hand instead:

1. In Render, click **New → Postgres**, give it a name, pick the **Free** plan and click **Create Database**.
2. When it is ready, copy its **Internal Database URL** (same region as the web service).
3. Open your `rookwise` web service → **Environment** → **Add Environment Variable**: key `DATABASE_URL`, value the URL you copied. Save; Render redeploys.

The tables are created automatically on first start. Without `DATABASE_URL` the server keeps data in `data/dev-db.json`, which is fine locally but is wiped whenever a Render instance restarts. Render's free Postgres expires after 30 days unless upgraded; any other Postgres (for example Neon or Supabase) works too, just paste its connection string as `DATABASE_URL`.

Render redeploys automatically on every push to `main`. On the free plan the web service sleeps when idle and takes up to a minute to wake up, and Render shows its own loading page meanwhile.

#### Always-on front page (no Render loading page)

Render **static sites** never sleep. Put the app on one and let it forward `/api` to the web service; the welcome intro then shows a "Waking the server" bar instead of Render's page:

1. In Render, click **New → Static Site** and pick this repository.
2. Build command: `npm ci --include=dev && npm run build`. Publish directory: `dist`.
3. After it is created, open **Redirects/Rewrites** and add two rules, in this order:
   - Source `/api/*`, Destination `https://YOUR-WEB-SERVICE.onrender.com/api/*`, Action **Rewrite**
   - Source `/*`, Destination `/index.html`, Action **Rewrite**
4. Share the static site's address. Accounts and the coach keep working because the API is reached through the same address. The coach is limited to `TEACHER_RATE_LIMIT` questions per visitor per hour (30 by default) to protect your API budget.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | (none) | Enables the AI coach with Google Gemini. Used first when set. The key stays on the server. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model used by the coach. |
| `ANTHROPIC_API_KEY` | (none) | Enables the AI coach with Claude instead, when no Gemini key is set. |
| `TEACHER_MODEL` | `claude-opus-5-5` | Claude model used by the coach. |
| `TEACHER_EFFORT` | `medium` | Claude only: `low`, `medium` or `high`. Lower is faster and cheaper. |
| `TEACHER_RATE_LIMIT` | `30` | Coach requests allowed per visitor per hour. |
| `DATABASE_URL` | (none) | Postgres connection string for accounts and reports. Without it a local JSON file is used. |
| `PORT` | `8787` | API/production server port. |

With Claude, the teacher request enables the API's server-side fallback (`fallbacks: "default"`), so if a safety classifier declines a request it is retried on a suitable fallback model automatically.

## How move classification works

Each position is analysed with Stockfish (depth 14 by default, adjustable in the Review tab). Evaluations are turned into winning chances, and each move is judged by how much winning chance it gave up:

| Class | Rule |
| --- | --- |
| Brilliant | A best or near-best move (≤2% loss) that sacrifices material which isn't won back within the engine's main line, and leaves you better (or mating). |
| Great | The engine's top move when the second-best move would have been at least 15% worse (an "only move"). |
| Best | The engine's top move. |
| Excellent / Good | Under 2% / 5% loss. |
| Inaccuracy / Mistake / Blunder | Under 10% / 20% / 20% or more loss. |
| Miss | A 10%+ loss right after the opponent's mistake, failing to punish it. |
| Forced | The only legal move. |

Move accuracy uses `103.17 · e^(−0.0435 · loss) − 3.17`; a player's accuracy blends the mean and harmonic mean of their move accuracies, so a few big errors weigh more.

## Project layout

```
server/index.ts          Express API: /api/teacher (Gemini or Claude, streamed via server/ai.ts), /api/health; serves dist/ in production
src/lib/engine.ts        Stockfish Web Worker wrapper (UCI, MultiPV, cancellation)
src/lib/review.ts        Game review: classification, accuracy
src/lib/importers.ts     Chess.com and Lichess public API clients
src/lib/game.ts          PGN parsing and chess helpers (chess.js)
src/lib/sounds.ts        Web Audio sound effects
src/components/Board.tsx Board, arrows, badges and move animations
src/components/Panels.tsx Eval bar, eval graph, move list, summary, import panel
src/components/Teacher.tsx AI teacher chat
```

## Credits and licenses

- Rookwise is licensed under the **GNU GPL v3 or later** (see `LICENSE`), because it bundles Stockfish.
- [Stockfish](https://stockfishchess.org/) (GPLv3) via [stockfish.js](https://github.com/nmrugg/stockfish.js) by Nathan Rugg.
- Chess pieces: "cburnett" set by [Colin M.L. Burnett](https://en.wikipedia.org/wiki/User:Cburnett), GPLv2+.
- [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause) for move generation and PGN parsing.
- Rookwise has its own design, artwork choices and sounds, and is not affiliated with Chess.com or Lichess. It only reads public game data through their documented APIs.
