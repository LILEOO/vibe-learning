# Vibe Learning

[中文](README.md) · **English**

Type a sentence about anything you want to learn. As AI explains it, it draws a custom diagram alongside the explanation—showing the parts, how they connect, and the underlying rule—so you can reason forward on your own.

Runs locally on your Mac using your own **Claude Code** or **Antigravity CLI (`agy`)** account and quota.

![Home page: type what you want to learn](docs/images/home.png)

![Step-by-step diagram: one change per step with the explanation right beside it](docs/images/step.png)

![Final step: the complete mental model connected](docs/images/answer.png)

## What It Does

- **A custom-drawn diagram for every answer**: Real terminology paired with plain explanations. Sequential processes unfold step by step—each click reveals one change with its explanation drawn beside it, like a teacher on a whiteboard.
- **Select any passage to ask a follow-up**: Highlights anchor to the passage; side notes live next to the text and expand into full pages where you can dig deeper.
- **Track your learning path**: An outline on the left, a visual map at the top, and 18 subtle page colors for marking key notes.
- **Retell to test understanding**: Explain a concept in your own words; AI draws *your* mental model, compares it against the accurate one, highlights mistakes/gaps, and lets you bookmark the corrected model to **Mental Models** on the home page.
- **Multi-agent, live model & thinking effort switcher**: Works with both **Claude Code (`claude`)** and **Antigravity CLI (`agy`)**. See the active model and thinking effort right in the top bar and switch Agent, Model, or Thinking Effort (`Low` / `Medium` / `High` / `XHigh` / `Max`, dynamically matched to what each model supports) anytime—taking effect on the next question without restarting.
- **Per-topic local folder attachment (read-only)**: Click **Add folder** in the home composer or the folder button in the learning page top bar to pick local directories via macOS Finder, paste a path, or reuse recent folders (up to 8 per topic). AI gets read-only access to the attached folders without enabling global `readAnywhere`.
- **Chinese / English switching**: One-click `EN` / `中文` toggle switches both the UI and future AI answers/diagrams/topic prep between English and Chinese while keeping past notes intact.
- **100% local**: All learning history stays in `~/.vibe-learning/` on your machine.

## Installation (macOS)

Requires a Mac with either [Claude Code](https://claude.com/claude-code) (`claude`) or [Antigravity CLI](https://antigravity.google/docs/getting-started) (`agy`) installed and signed in.

**Option 1 (Recommended)** — In Claude Code or Antigravity, send:

```
Help me install Vibe Learning: https://github.com/Tasihi89/vibe-learning
```

**Option 2** — Run in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/Tasihi89/vibe-learning/main/install.sh | bash
```

The installer checks for `claude` or `agy`, places the app in `~/.claude/skills/vibe-learning/` (and symlinks `~/.gemini/config/skills/vibe-learning` when `agy` is installed so `/vibe-learning` works in both CLIs), installs an isolated Node >=18 runtime under `~/.vibe-learning/_node/` if needed, builds `Vibe Learning.app`, puts a shortcut on your Desktop, and opens `http://127.0.0.1:4178/`.

## Usage

- **Open**: Click **Vibe Learning** on your Desktop (or in Applications), or type `/vibe-learning` in Claude Code / Antigravity.
- **Learn**: Type what you want to learn on the home page and press Enter.
- **Follow up**: Select any text in an answer and click **Ask AI** or **Highlight**.
- **Retell**: Hover an answer card and click the retell icon in the top-right corner.
- **Switch Agent / Model / Thinking Effort**: Click the model pill in the top bar (e.g., `Gemini 4 Neon · High ▾` or `Claude Opus · High ▾`). Antigravity models are discovered dynamically via `agy models`.
- **Switch Language**: Click `EN` / `中文` in the top bar.
- **Attach Local Folders**: Click **Add folder** in the home composer or the folder pill in the learning page top bar to attach up to 8 read-only local folders to the current topic (via Finder picker, path input, or recent folders).

## Configuration & Privacy

- **Settings (`~/.vibe-learning/settings.json`)**: UI selections (`lang`, `backend`, `model`, `effort`, `backendPrefs`) are saved here automatically. You can also set `VIBE_LEARNING_LANG`, `VIBE_LEARNING_BACKEND` (`claude` | `agy`), `VIBE_LEARNING_MODEL`, and `VIBE_LEARNING_EFFORT` via environment variables.
- **Sandbox**: The AI can search the web, read only the current topic folder and listed `sources` (unless `"readAnywhere": true` is explicitly set in `settings.json`), write only inside the topic's `files/` directory, and cannot run shell commands.
- **No external CDN**: Browser libraries (`marked`, `DOMPurify`, `KaTeX`) are vendored locally under `vendor/`.

## Architecture

```
Browser UI  ⇄  serve.mjs (local server, 127.0.0.1:4178)  ⇄  agents.mjs (claude / agy CLI)
                     │
              ~/.vibe-learning/<topic>/: topic.json, data/qa/<id>.json, files/
```

See `answer-spec.md` / `answer-spec.en.md` for the visual answer spec, `docs/design.md` for design rationale, and `AGENTS.md` before contributing.

## License

[MIT](LICENSE). Vendored libraries and their licenses are listed in [`vendor/`](vendor/README.md).
