# OpenCode Usage

A small OpenCode V2 TUI plugin showing **remaining ChatGPT and OpenCode Go quota**,
in sessions and on the home screen. For the terminal interface, not the desktop app.

Based on [opencode-quota](https://github.com/slkiser/opencode-quota). This
version keeps the limits in the status line without adding a sidebar.

| Session                                                                | Home                                                                 |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| ![ChatGPT quota in the session prompt footer](docs/images/session.png) | ![ChatGPT quota in the home-screen status row](docs/images/home.png) |

The screenshots show the OpenAI view. OpenCode Go adds a third monthly window.

Percentages, bars, reset countdowns, and a theme-aware pacing marker. Adapts to narrow windows.
Supports OpenAI ChatGPT (5-hour and weekly) and OpenCode Go (5-hour, weekly, and monthly).

## Install

Requires OpenCode V2. Choose one installation method.

### From GitHub

```sh
opencode plugin add github:aleksa-codes/opencode-usage
```

OpenCode installs the plugin globally. No clone or build is needed.

### From a local checkout

```sh
git clone https://github.com/aleksa-codes/opencode-usage.git
cd opencode-usage
bun install --frozen-lockfile
bun run build:tui
pwd
```

Add the absolute path printed by `pwd` to the `plugins` array in
`~/.config/opencode/opencode.json` (or `opencode.jsonc` if you use that):

```json
{
  "plugins": ["/absolute/path/to/opencode-usage"]
}
```

Keep your other plugin entries, but remove the GitHub entry for this plugin if
you are switching to a local checkout. Point at the checkout directory, not
`dist/tui.js`, so OpenCode loads both the server and TUI parts.

## Sign in

### OpenAI ChatGPT

`/connect` → **OpenAI** → **Codex browser (legacy)** or **Codex device code (legacy)**.

**OAuth is required; API keys are not supported.** Use a legacy Codex login if
the newer “Sign in with ChatGPT” login cannot fetch quota. The plugin accepts
OpenCode's active OAuth credential, but OpenAI decides whether it can access usage.
Uses your OpenCode login, not the Codex CLI.

### OpenCode Go

Subscribe to Go, Go Plus, or Go Teams in the [OpenCode Console](https://opencode.ai/console),
then `/connect` → **OpenCode** and sign in with your OpenCode account.

The plugin reads the active OpenCode account connection. It does not need a
separate Go API key or key entry. A service account key connected through
OpenCode also works. If the workspace has no active Go subscription, the plugin
reports that Go is not active instead of showing Go quota.

The plugin writes no credentials or quota data to disk; OpenCode manages stored
login credentials. Open the OpenCode TUI (or run `/reload` if it is already open).
Once signed in, look for quota on the home screen and in the session footer.

## Refresh, display, and privacy

- Requests a quota check one second after session execution ends and every five minutes
  while the display is mounted. A 30-second cooldown or error backoff can delay the
  actual request. Replies during the cooldown queue a follow-up check. Countdowns
  update every minute.
- Failed checks keep the last values visible and mark them with `~`. Retries wait at
  least five minutes, or longer if the provider sends a `Retry-After` response.
- In a session, the footer shows the provider for the model in use first, then the
  other provider when both fit. The home footer shows both providers when they fit.
  Narrow layouts drop bars, shorten labels, tighten spacing, and then drop reset
  countdowns. If both providers still cannot fit, the inactive provider is dropped.
  Sessions hide quota when the active provider cannot fit. If the model in use has
  no quota data, the session footer shows that provider's message instead of the
  other provider's numbers.
- OpenAI shows 5-hour and weekly windows. OpenCode Go adds a monthly window. The
  monthly pacing marker approximates a 30-day cycle because a billing month is not a
  fixed length.
- Bar markers use the theme's background color and help pace usage until reset.
  Credentials come from OpenCode's integration API; OpenCode handles OAuth refresh.
- OpenAI's usage endpoint and OpenCode's Go usage endpoint are undocumented or
  experimental and may change independently of OpenCode.

## Development

```sh
bun install
bun run typecheck
bun run lint
bun run format:check
bun run build:tui
```

OpenCode loads the package's server and TUI exports through its global plugin
configuration. No publishing or install-time build is required.

**After changing the TUI or shared sources, rebuild and commit `dist/tui.js`.**
The TUI is precompiled with Solid because Git-installed packages live in
`node_modules`, where OpenTUI skips runtime TSX compilation.

No automated test suite is configured. Check rendering and behavior inside the
OpenCode TUI.

## For agents

See [AGENTS.md](AGENTS.md) for local checks and the TUI bundle requirements.

## License

[MIT](LICENSE)
