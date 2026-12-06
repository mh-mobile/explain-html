# explain-html

English | [日本語](README.ja.md)

A Claude Code skill that turns something you want to understand (a PR, an issue, a tool) into an
interactive HTML explainer page, written freely for the topic: diagrams you can step through, code
you can follow, things you can try. Select any part of the page and ask about it.

Ask the agent `/explain-html <what you want to understand>`. It asks what you want to decide,
researches the topic (running what it can and recording the checks), writes the page, checks it (at
phone width and in dark mode, where it can see the page), and opens it in your browser (or in T3 Code's preview pane). When you
press 終える (finish) on the page, it reads your questions and answers and tells the original work
what you learned.

![An explainer page with the Q&A panel open](docs/screenshot.png)

> The skill and the page controls are written in Japanese. It is the HTML sibling of
> [explain-video](https://github.com/mh-mobile/explain-video).

## What you can do

- **Ask about any part.** Press `? 質問`, click a place on the page, and write a question.
  `claude -p` answers, reading that part, the page and the topic's records. Answers stream in, and
  stay attached to the place.
- **Come back to it.** 問答 lists your questions and answers. They are saved in `qa.jsonl` and come
  back when you open the page again; 消す deletes one.
- **Send to ArtiTail.** `ArtiTail へ` sends the page, its records and your Q&A to
  [ArtiTail](https://github.com/mh-mobile/artitail). Sending again adds a version.
- **Finish from the page.** 終える lets you write what to tell the original work, then stops the
  page's server; the agent picks it up from there.

What it makes stays in `~/.explain-html/<date>-<topic>/`. Delete a folder when you no longer need it.

### What leaves your machine

- A question runs `claude -p`, which sends it, the part you selected, and what it reads in the topic folder
  (the page, `reader.md`, `checks.json`, cloned code in `repos/`) to Anthropic, as any Claude Code session
  does. It can only read (`--restricted`, Read/Grep/Glob, the topic folder).
- `ArtiTail へ` uploads the pages, `assets/`, `reader.md`, `checks.json` and the Q&A to the ArtiTail URL you
  set. Nothing is sent without it. Don't put secrets in those files.

The page is served by `serve.mjs` on 127.0.0.1 only. Questions need a per-run token that only the
page has, and requests with another `Host` are refused.

## Requirements

- macOS (Linux may work but is untested).
- [Claude Code](https://claude.com/claude-code) (`claude` answers the questions; it uses your Claude usage).
- Node.js 18+.
- For ArtiTail: an ArtiTail URL in `ARTITAIL_URL` or `~/.diagwalk/artitail-url`, and curl.

## Install

```sh
git clone https://github.com/mh-mobile/explain-html.git ~/explain-html
mkdir -p ~/.claude/skills && ln -s ~/explain-html ~/.claude/skills/explain-html
```

Then type `/explain-html` with a topic in a new Claude Code session.

Codex should work too (untested): link it into `~/.agents/skills` instead, and mention it as `$explain-html`. Codex asks before writing outside the workspace or using the network.

## Files

- `SKILL.md`: the procedure the agent follows.
- `serve.mjs`: serves a topic folder and answers questions. `node serve.mjs --self-test` runs its checks.
- `ask.js`: the question panel the server adds to the page.
- `artitail.mjs`: sends files to ArtiTail as one artifact.

## Credits

Asking questions attached to a place and returning to the main thread comes from
[understand-mode](https://github.com/fkubota/understand-mode) and
[diagwalk](https://github.com/mh-mobile/diagwalk). No code is copied.

## License

MIT OR Apache-2.0, at your option.
