# opencode-model-picker

An OpenCode TUI plugin that replaces the flat model list with a **collapsible, provider-grouped picker** and a **persistent scrollbar**.

The built-in model dialog shows every model in one long flat list. When you have a dozen providers and hundreds of models, finding the right one means scrolling blind — there is no scrollbar, and no way to collapse a provider you don't care about.

This plugin fixes both.

## Features

- **Collapsible provider groups** — each provider is a header row with a model count; collapse it to hide all of its models.
- **Persistent scrollbar** — the list always shows a scrollbar, so you can see how far through the list you are.
- **Full-height layout** — the list fills the available terminal height instead of being capped at a fraction of the screen.
- **Search** — filter by provider or model name.
- **Keyboard and mouse** — arrow keys to move, click a header to collapse it, click a model to select it.
- **Remembers where you came from** — `esc` returns to the session or home screen you opened it from.
- **Saves your choice** — selecting a model writes it to your global config and restarts the background service so the change takes effect.

## Install

Add the plugin to your global `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-model-picker"]
}
```

Or, for a TUI-only install that stays active against remote servers, add it to `cli.json`:

```json
{
  "plugins": ["opencode-model-picker"]
}
```

Then restart OpenCode.

### From a local checkout

```jsonc
{
  "plugins": ["/absolute/path/to/opencode-model-picker"]
}
```

The package exposes its TUI part through `exports["./tui"]`, so a local directory works the same way as a published package.

## Usage

Open the picker with any of:

- `/models` (slash command)
- `ctrl+m`
- the command palette — it appears under **Suggested**, next to *Switch model*

| Key | Action |
| --- | --- |
| `↑` `↓` | Move the cursor |
| `←` `→` or `space` | Collapse / expand the provider under the cursor |
| `a` | Expand all providers |
| `A` | Collapse all providers |
| `enter` | Select the model and save it as default |
| `/` | Search by provider or model name |
| `esc` | Close and return to where you came from |

Clicking a provider header toggles it; clicking a model selects it.

## How saving works

Selecting a model writes it to the **global** config at `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "model": { "providerID": "anthropic", "model": "claude-sonnet-4" }
}
```

A few details worth knowing, because they are easy to get wrong:

- OpenCode loads `opencode.json` **and** `opencode.jsonc` from that directory, in that order. `opencode.jsonc` loads last and **overrides** `opencode.json`, so the plugin writes the `.jsonc` file when it exists.
- The `model` field is normalised to an object `{ providerID, model }`. A `"provider/model"` string is accepted on read but the object form is what the plugin writes.
- The background service caches configuration. The plugin runs `opencode service restart` after writing so the new value is actually picked up.

This changes the **default model for new sessions**. The TUI plugin API does not expose a way to hot-switch the current session's model, so restart OpenCode after selecting.

## Requirements

- OpenCode with TUI plugin support (`@opencode/plugin/tui`)
- Peer dependencies provided by OpenCode at runtime: `@opentui/core`, `@opentui/solid`, `solid-js`

You do not need to install the peer dependencies yourself — OpenCode resolves them.

## License

MIT
