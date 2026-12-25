# OpenCode Usage

A small OpenCode V2 plugin showing **remaining ChatGPT and OpenCode Go quota**
in the OpenCode TUI and in OpenCode Desktop.

Based on [opencode-quota](https://github.com/slkiser/opencode-quota). This
version keeps the limits inline without adding a sidebar.

The OpenCode TUI shows quota in sessions and on the home screen. OpenCode Desktop
adds a quota card above the Home session list and a compact meter above the composer
input. The screenshots below show both interfaces.

| Interface            | Session                                                                                                            | Home                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| **OpenCode TUI**     | ![OpenCode TUI quota in the session prompt footer](docs/images/session.png)                                        | ![OpenCode TUI quota in the home-screen status row](docs/images/home.png)       |
| **OpenCode Desktop** | ![OpenCode Go quota meter with three windows and a hover card above the composer](docs/images/desktop-session.png) | ![OpenCode Desktop usage card on the home screen](docs/images/desktop-home.png) |

The OpenCode TUI screenshots show the OpenAI view. The OpenCode Desktop session
screenshot shows OpenCode Go with its three windows, while the OpenCode Desktop
Home card shows both providers.

Percentages, bar or ring meters, reset countdowns, and a theme-aware pacing marker. Adapts to narrow windows.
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
`dist/tui.js`, so OpenCode loads the server, OpenCode TUI, and OpenCode Desktop
parts.

The same plugin entry covers both interfaces. The OpenCode TUI loads it
automatically. In OpenCode Desktop, open **Settings > Extensions > Plugins** and
enable the plugin when asked. Desktop asks for the `server-rpc` capability so
its window can call the quota method on the server.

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
login credentials. Open the OpenCode TUI (or run `/reload` if it is already open),
or enable the plugin in OpenCode Desktop. Once signed in, look for quota in the
OpenCode TUI home screen and session footer, or in the OpenCode Desktop Home card
and the meter above the composer input.

## Refresh, display, and privacy

- Requests a quota check one second after session execution ends and every five minutes
  while the display is mounted. A 30-second cooldown or error backoff can delay the
  actual request. Replies during the cooldown queue a follow-up check. Countdowns
  update every minute.
- Failed checks keep the last values visible and mark them with `~`. Retries wait at
  least five minutes, or longer if the provider sends a `Retry-After` response.
- In an OpenCode TUI session, the footer shows the provider for the model in use
  first, then the other provider when both fit. The home footer shows both providers
  when they fit. Narrow layouts drop bars, shorten labels, tighten spacing, and then
  drop reset countdowns. If both providers still cannot fit, the inactive provider
  is dropped. Sessions hide quota when the active provider cannot fit. If the model
  in use has no quota data, the session footer shows that provider's message instead
  of the other provider's numbers.
- In OpenCode Desktop, the Home card shows both providers, every quota window,
  reset countdowns, and any sign-in or error message. Each window has a ring for
  remaining quota and a tick for the on-pace level. The composer meter sits above
  the input, aligned with the composer, and shows the model provider's windows as
  slim bars with pacing ticks, window labels, percentages, and reset countdowns.
  When the model provider is not OpenAI or OpenCode Go, the meter falls back to
  the first connected provider and shows its name. Items wrap onto another line
  when side panels narrow the dock. Hover cards explain remaining quota, reset
  time, and pace in plain language. If the provider is not connected, its message
  replaces the meter. The Home card includes a refresh button.
- OpenAI shows 5-hour and weekly windows. OpenCode Go adds a monthly window. The
  monthly pacing marker approximates a 30-day cycle because a billing month is not a
  fixed length.
- OpenCode TUI bar markers use the theme's background color; OpenCode Desktop bar
  and ring ticks use the strong text color. Both help pace usage until reset.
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

OpenCode loads the package's server, OpenCode TUI, and OpenCode Desktop exports
through its global plugin configuration. No publishing or install-time build is
required.

The OpenCode Desktop GUI part lives in `gui/` and targets the experimental GUI API
(`@opencode/plugin/gui-experimental`, contract 1.22). OpenCode Desktop loads
`gui/plugin.toml` and `gui/init.ts` directly, so there is no build step for it.
`bun run typecheck` checks both `src/` and `gui/`. For local OpenCode Desktop checks,
use a separate test setup instead of changing your global plugin entry.

**After changing the OpenCode TUI or shared sources, rebuild and commit `dist/tui.js`.**
The OpenCode TUI is precompiled with Solid because Git-installed packages live in
`node_modules`, where OpenTUI skips runtime TSX compilation.

No automated test suite is configured. Check rendering and behavior inside the
OpenCode TUI and OpenCode Desktop.

## For agents

See [AGENTS.md](AGENTS.md) for local checks, OpenCode Desktop GUI notes, and the
OpenCode TUI bundle requirements.

## License

[MIT](LICENSE)
