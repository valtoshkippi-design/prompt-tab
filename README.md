# prompt-tab

See what each Claude Code prompt cost.

`prompt-tab` reads the transcripts Claude Code already keeps on your computer and groups every API call under the prompt that started it, including the subagents it launched. You get a bill per prompt instead of one number per day.

No API key, no account, no network. It only reads files under `~/.claude/projects`.

Made by [@NateWeb3AI](https://x.com/NateWeb3AI). Follow along on X for what I build with Claude Code next.

> Personal tool, shared as is. It works on my machine with Claude Code 2.1. Issues are welcome, but I can't promise fixes.

## Run

Needs Node.js 18 or newer.

```
npx github:valtoshkippi-design/prompt-tab              # today's prompts, most expensive first
npx github:valtoshkippi-design/prompt-tab --days 7     # the last 7 days
npx github:valtoshkippi-design/prompt-tab --watch      # live view of the current session
```

To get a short `prompt-tab` command instead, install it once: `npm install -g github:valtoshkippi-design/prompt-tab`.

Options:

| Option | What it does |
|---|---|
| `--days N` | Prompts from the last N days |
| `--session` | Only the most recent session |
| `--watch` | Refresh the current session every 3 seconds |
| `--top N` | Rows to show (default 15) |
| `--sort time` | Oldest first instead of most expensive |
| `--hide-prompts` | Show `prompt #1` instead of your text, for screenshots |
| `--auto` | Include automated turns (scheduled tasks, resumed sessions) |
| `--json` | Machine-readable output |

## Estimate before you start

```
npx github:valtoshkippi-design/prompt-tab estimate "build a 3D chart in Blender for a post"
```

It finds the most similar jobs in your own history and shows what they cost. It matches words, so describe the task in the language you usually write your prompts in. A job is a prompt plus the short follow-ups after it ("yes, go", "try again"), since those belong to the same piece of work.

This is a rough guide, not a prediction. I tested it on my own history by hiding each past job and estimating it from the rest: the estimate was typically off by about 2x, while just guessing "a typical job" was off by about 2.6x. Similar jobs often differ in cost by 5x or more, so it shows what they actually cost instead of a tight range. It gets better as your history grows, and it needs your prompts to describe the task (one-word replies can't be matched).

## A band above the prompt (Claude Code plugin)

This repository is also a Claude Code plugin. It puts one line above the prompt box with the cost of your current prompt, the session so far, and how full the context window is:

```
◆ prompt-tab │ this prompt $0.23 │ session $22.7 │ context ▰▰▱▱▱▱▱▱▱▱ 246K · 25%
```

The prompt's cost turns from green to amber to red as it grows, and so does the context bar. It refreshes every 4 seconds. I tested it in the desktop app's Code tab; the terminal draws the same band, but I haven't tried it there yet.

Install it with two commands in any terminal (PowerShell, bash, zsh). They work even if you only use the desktop app, because `npx` fetches the Claude Code CLI just for this:

```
npx -y @anthropic-ai/claude-code plugin marketplace add valtoshkippi-design/prompt-tab
npx -y @anthropic-ai/claude-code plugin install prompt-tab@prompt-tab --scope user
```

Then open a new session. If you have the `claude` command already, drop the `npx -y @anthropic-ai/claude-code` part, or run `/plugin install prompt-tab@prompt-tab` inside a terminal session after adding the marketplace.

To remove it: `npx -y @anthropic-ai/claude-code plugin uninstall prompt-tab@prompt-tab`.

The plugin runs `node` from this repository, so Node.js 18 or newer has to be on your PATH.

## Status line

If you prefer the classic status line at the bottom of terminal Claude Code, install the command globally (see Run) and add this to `~/.claude/settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "prompt-tab statusline" }
}
```

It prints something like `this prompt $0.42 · session $5.10 · ctx 120K`.

## What the numbers mean

- **cost**: every logged API call for that prompt, priced at Anthropic's API list prices (see `src/price.js`). Cache reads and cache writes are priced separately, and Haiku 5.5 prompts over 100K tokens use the higher rate.
- **calls**: API requests the prompt took, subagents included.
- **ctx**: the biggest context window used in one call.
- **time**: from your prompt to the last response.

On a Pro or Max plan you don't pay per token. There the number is what the same work would cost through the API, which is still a good way to see which prompts are heavy.

## Accuracy

I checked the prices against the totals Claude Code records itself. For Sonnet 5.5 and Opus 5.5 the per-call prices match exactly. Claude Code's own total runs about 10% higher than the sum of logged calls, because some background requests (context compaction, for example) are not written to the transcript. `prompt-tab` shows only what it can attribute to a prompt.

When Claude Code resumes or forks a session it copies the history into a new file. `prompt-tab` counts each API call once.

## License

MIT. Questions and ideas: [@NateWeb3AI](https://x.com/NateWeb3AI) on X.
