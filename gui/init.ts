import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

const REFRESH_INTERVAL_MS = 5 * 60_000
const REFRESH_COOLDOWN_MS = 30_000
const REFRESH_AFTER_EXECUTION_MS = 1_000
const CLOCK_TICK_MS = 60_000

type UsageProviderId = "openai" | "opencode-go"
type UsageWindowId = "five_hour" | "week" | "month"
type UsageTone = "success" | "warning" | "danger"

interface UsageWindow {
  id: UsageWindowId
  percentRemaining: number
  resetAt: number | null
}

interface UsageProviderSnapshot {
  provider: UsageProviderId
  state: "ready" | "missing" | "error"
  windows: UsageWindow[]
  stale: boolean
  message: string
}

interface UsageSnapshot {
  providers: UsageProviderSnapshot[]
  state: "ready" | "missing" | "error"
  checkedAt: number | null
  stale: boolean
  message: string
}

const WINDOW_LABELS: Record<UsageWindowId, string> = {
  five_hour: "5h",
  week: "7d",
  month: "30d",
}

const WINDOW_TITLES: Record<UsageWindowId, string> = {
  five_hour: "5-hour limit",
  week: "Weekly limit",
  month: "Monthly limit",
}

const WINDOW_LENGTH_MS: Record<UsageWindowId, number> = {
  five_hour: 5 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
  // Billing months vary in length; 30 days is close enough for pacing.
  month: 30 * 24 * 60 * 60_000,
}

const TONE_COLOR = {
  success: "status-success",
  warning: "status-warning",
  danger: "status-danger",
} as const

const CARD: Readonly<UiFrameProps> = Object.freeze({
  w: "full",
  px: 16,
  py: 12,
  gap: 10,
  radius: 10,
  fill: "surface-1",
  border: "border-weak",
  borderWidth: 0.5,
})

const CARD_TITLE: Readonly<UiTextProps> = Object.freeze({
  size: 13,
  weight: "semibold",
  color: "text-strong",
})

const META_TEXT: Readonly<UiTextProps> = Object.freeze({
  size: 11,
  color: "text-muted",
  tabular: true,
})

const HOME_PROVIDER_NAME: Readonly<UiTextProps> = Object.freeze({
  size: 13,
  weight: "medium",
  color: "text-strong",
  w: 96,
})

const HOME_WINDOW_LABEL: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  weight: "medium",
  color: "text-muted",
})

const HOME_WINDOW_PERCENT: Readonly<UiTextProps> = Object.freeze({
  size: 13,
  weight: "semibold",
  tabular: true,
})

const HOME_RESET: Readonly<UiTextProps> = Object.freeze({
  size: 11,
  color: "text-muted",
  tabular: true,
})

const LEGEND_TEXT: Readonly<UiTextProps> = Object.freeze({
  size: 11,
  color: "text-muted",
  wrap: true,
  shrink: true,
  minW: 0,
})

const MESSAGE_TEXT: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  color: "status-warning",
  shrink: true,
  minW: 0,
  truncate: true,
})

const MUTED_MESSAGE_TEXT: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  color: "text-muted",
  shrink: true,
  minW: 0,
  truncate: true,
})

const METER_PROVIDER: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  weight: "medium",
  color: "text-muted",
  lineHeight: 14,
})

const METER_WINDOW_LABEL: Readonly<UiTextProps> = Object.freeze({
  size: 11,
  weight: "medium",
  color: "text-muted",
  lineHeight: 14,
})

const METER_WINDOW_PERCENT: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  weight: "semibold",
  tabular: true,
  lineHeight: 14,
})

const METER_WINDOW_RESET: Readonly<UiTextProps> = Object.freeze({
  size: 10.5,
  color: "text-muted",
  tabular: true,
  lineHeight: 14,
})

const METER_MESSAGE: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  color: "text-muted",
  lineHeight: 14,
  shrink: true,
  minW: 0,
  truncate: true,
})

const METER_WARNING: Readonly<UiTextProps> = Object.freeze({
  ...METER_MESSAGE,
  color: "status-warning",
})

const TOOLTIP_TITLE: Readonly<UiTextProps> = Object.freeze({
  size: 12,
  weight: "semibold",
  color: "text-strong",
})

const TOOLTIP_PROVIDER: Readonly<UiTextProps> = Object.freeze({
  size: 11,
  weight: "medium",
  color: "text-muted",
})

const TOOLTIP_PERCENT: Readonly<UiTextProps> = Object.freeze({
  size: 13,
  weight: "semibold",
  tabular: true,
})

const TOOLTIP_MUTED: Readonly<UiTextProps> = Object.freeze({
  size: 11.5,
  color: "text-muted",
  lineHeight: 15,
})

const TOOLTIP_BODY: Readonly<UiTextProps> = Object.freeze({
  size: 11.5,
  color: "text-base",
  lineHeight: 15,
})

const TOOLTIP_DETAIL: Readonly<UiTextProps> = Object.freeze({
  size: 11,
  color: "text-muted",
  lineHeight: 15,
  wrap: true,
})

const TOOLTIP_WARNING: Readonly<UiTextProps> = Object.freeze({
  ...TOOLTIP_DETAIL,
  color: "status-warning",
})

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Composer = ctx.GetService("Composer")
  const Sessions = ctx.GetService("Sessions")
  const changed = ctx.CreateSignal()

  let snapshot: UsageSnapshot | undefined
  let now = Date.now()
  let pending = false
  let disposed = false
  let inFlight: Promise<void> | undefined
  let rerun = false
  let executionTimer: ReturnType<typeof setTimeout> | undefined
  let cooldownTimer: ReturnType<typeof setTimeout> | undefined
  let refreshAfter = 0

  const clockTimer = setInterval(() => {
    now = Date.now()
    changed.Fire()
  }, CLOCK_TICK_MS)

  const usageTimer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS)

  const stopExecutions = Server.OnEvent<{ sessionID?: string }>("session.execution").Connect(
    (event) => {
      const sessionID = event.data?.sessionID
      if (typeof sessionID !== "string" || sessionID !== Sessions.Routed()?.id) return
      refreshAfter = Date.now()
      if (executionTimer !== undefined) clearTimeout(executionTimer)
      if (cooldownTimer !== undefined) {
        clearTimeout(cooldownTimer)
        cooldownTimer = undefined
      }
      executionTimer = setTimeout(() => {
        executionTimer = undefined
        void refresh()
      }, REFRESH_AFTER_EXECUTION_MS)
    }
  )

  const stopConnected = Server.Connected.Connect((connected) => {
    if (disposed) return
    if (connected) void refresh()
    changed.Fire()
  })

  const stopRoute = Sessions.RoutedChanged.Connect(() => {
    if (disposed) return
    changed.Fire()
    if (Server.IsLive()) void refresh()
  })

  // The active model selects which provider leads the composer quota meter.
  const stopPicker = Composer.PickerChanged.Connect(() => {
    if (!disposed) changed.Fire()
  })

  const stopModel = Server.OnEvent("session.model.selected").Connect(() => {
    if (!disposed) changed.Fire()
  })

  ctx.Disposing.Connect(() => {
    disposed = true
    clearInterval(clockTimer)
    clearInterval(usageTimer)
    if (executionTimer !== undefined) clearTimeout(executionTimer)
    if (cooldownTimer !== undefined) clearTimeout(cooldownTimer)
    stopExecutions.Disconnect()
    stopConnected.Disconnect()
    stopRoute.Disconnect()
    stopPicker.Disconnect()
    stopModel.Disconnect()
  })

  ctx.AddSlot({
    id: "usage-home",
    at: "home.main",
    render: (view) => homeCard(view),
  })

  ctx.AddSlot({
    id: "usage-composer",
    at: "composer.before",
    render: () => composerUsage(),
  })

  void refresh()

  function activeProvider(): UsageProviderId | undefined {
    const providerID = Composer.Model()?.providerId
    if (providerID === "openai" || providerID === "opencode-go") return providerID
    return undefined
  }

  function refresh(): Promise<void> {
    if (inFlight) {
      rerun = true
      return inFlight
    }
    pending = true
    changed.Fire()

    const request = (async () => {
      try {
        const res = await Server.RpcAsync<{ output?: unknown }>("opencode-usage", "snapshot", {})
        if (!res.ok) throw new Error(res.error ?? `Usage request failed (${res.status})`)
        const output = res.json?.output
        if (!isUsageSnapshot(output)) throw new Error("Invalid usage snapshot")
        if (!disposed) snapshot = output
      } catch {
        // Before the window connects, the first request has no server to reach. Keep the
        // loading state and retry when Server.Connected fires.
        if (!disposed && (Server.IsLive() || snapshot)) markFailed()
      } finally {
        if (!disposed) {
          now = Date.now()
          pending = false
          changed.Fire()
          queueCooldownRefresh()
        }
      }
    })()

    inFlight = request
    void request.finally(() => {
      if (inFlight !== request) return
      inFlight = undefined
      if (rerun && !disposed) {
        rerun = false
        void refresh()
      }
    })
    return request
  }

  function queueCooldownRefresh() {
    if (refreshAfter === 0) return
    if (cooldownTimer !== undefined) {
      clearTimeout(cooldownTimer)
      cooldownTimer = undefined
    }

    const value = snapshot
    if (
      value?.state === "ready" &&
      !value.stale &&
      value.checkedAt !== null &&
      value.checkedAt < refreshAfter
    ) {
      // A reply finished inside the server cooldown. Check again once the cooldown ends.
      cooldownTimer = setTimeout(
        () => {
          cooldownTimer = undefined
          void refresh()
        },
        Math.max(1_000, value.checkedAt + REFRESH_COOLDOWN_MS + 100 - Date.now())
      )
    } else {
      refreshAfter = 0
    }
  }

  function markFailed() {
    if (snapshot?.state === "ready") {
      snapshot = {
        ...snapshot,
        stale: true,
        providers: snapshot.providers.map((provider) =>
          provider.state === "ready" ? { ...provider, stale: true } : provider
        ),
      }
      return
    }

    if (!snapshot) {
      snapshot = {
        providers: [],
        state: "error",
        checkedAt: null,
        stale: false,
        message: "Usage unavailable",
      }
    }
  }

  function homeCard(view: View): UiNode | null {
    const active = activeProvider()
    const checked = snapshot ? updatedText(snapshot.checkedAt, now) : ""
    const header = ui.row(
      { key: "header", w: "full", align: "center", justify: "between", gap: 12 },
      [
        ui.text("Usage", CARD_TITLE, { key: "title" }),
        ui.row({ key: "meta", align: "center", gap: 6 }, [
          checked ? ui.text(checked, META_TEXT, { key: "checked" }) : null,
          ui.iconButton({
            key: "refresh",
            icon: "refresh",
            variant: "ghost-muted",
            size: "small",
            label: "Refresh usage",
            help: "Check quota now. Results can be cached for up to 30 seconds.",
            disabled: pending,
            onPress: view.Handler(() => {
              void refresh()
            }),
          }),
        ]),
      ]
    )

    let body: UiNode
    if (!snapshot) {
      body = loadingRow(12)
    } else if (snapshot.providers.length === 0) {
      body = ui.row({ key: "empty", gap: 8, align: "center" }, [
        ui.icon("circle-exclamation", { key: "icon", size: 14, color: "status-warning" }),
        ui.text(snapshot.message || "Usage unavailable", MESSAGE_TEXT, { key: "message" }),
      ])
    } else {
      body = ui.col(
        { key: "providers", w: "full", gap: 8 },
        orderedAll(snapshot, active).map((provider) => homeProviderRow(provider))
      )
    }

    const hasReady = snapshot?.providers.some((provider) => provider.state === "ready") ?? false
    const children: UiNode[] = [header, body]
    if (hasReady) {
      children.push(
        ui.text("Ring shows remaining. Tick marks the on-pace level.", LEGEND_TEXT, {
          key: "legend",
        })
      )
    }
    return ui.frame(CARD, children)
  }

  function homeProviderRow(provider: UsageProviderSnapshot): UiNode {
    const name = ui.text(providerLabel(provider.provider), HOME_PROVIDER_NAME, { key: "name" })

    if (provider.state !== "ready") {
      const style = provider.state === "error" ? MESSAGE_TEXT : MUTED_MESSAGE_TEXT
      return ui.row({ key: provider.provider, gap: 12, align: "center", wrap: true }, [
        name,
        ui.text(provider.message || "Not connected", style, { key: "message" }),
      ])
    }

    const children: UiNode[] = [
      name,
      ui.row(
        { key: "windows", gap: 14, align: "center", wrap: true, grow: 1, shrink: true, minW: 260 },
        provider.windows.map((window) => homeWindow(provider, window))
      ),
    ]
    if (provider.stale) children.push(staleBadge("bottom"))

    return ui.row(
      { key: provider.provider, w: "full", gap: 12, align: "center", wrap: true },
      children
    )
  }

  function homeWindow(provider: UsageProviderSnapshot, window: UsageWindow): UiNode {
    const tone = remainingTone(window.percentRemaining)
    const reset = window.resetAt !== null ? resetText(window.resetAt, now) : ""
    const children: UiNode[] = [
      usageRing(window, now, 28),
      ui.text(WINDOW_LABELS[window.id], HOME_WINDOW_LABEL, { key: "label" }),
      ui.text(`${Math.round(window.percentRemaining)}%`, HOME_WINDOW_PERCENT, {
        key: "percent",
        color: TONE_COLOR[tone],
      }),
    ]
    if (reset) children.push(ui.text(`· ${reset}`, HOME_RESET, { key: "reset" }))

    return ui.tooltip({ key: window.id, side: "bottom", align: "center", gap: 6 }, [
      ui.row(
        {
          key: "window",
          gap: 6,
          align: "center",
          label: windowHelp(provider, window, now),
        },
        children
      ),
      windowTooltip(provider, window, now),
    ])
  }

  function composerUsage(): UiNode | null {
    const active = activeProvider()
    if (!snapshot) return meterLoading()

    const current = focusedProvider(snapshot, active)
    if (!current) {
      return meterMessage(snapshot.message || "Usage unavailable", false)
    }
    if (current.state !== "ready") {
      const message = current.message || snapshot.message || "Usage unavailable"
      return meterMessage(message, current.state === "error")
    }

    return readyMeter(current, active === undefined)
  }

  function readyMeter(provider: UsageProviderSnapshot, showProvider: boolean): UiNode {
    const children: UiNode[] = []
    if (showProvider) {
      const providerChildren: UiNode[] = [
        ui.text(providerLabel(provider.provider, true), METER_PROVIDER, { key: "provider" }),
      ]
      if (provider.stale) providerChildren.push(staleBadge("top"))
      children.push(
        ui.row(
          {
            key: "provider-group",
            gap: 2,
            align: "center",
            help: summaryHelp(provider),
            helpSide: "top",
          },
          providerChildren
        )
      )
    }

    children.push(...provider.windows.map((window) => meterWindow(provider, window)))
    if (!showProvider && provider.stale) children.push(staleBadge("top"))

    return ui.row(
      {
        key: "composer-meter",
        w: "full",
        minH: 18,
        justify: "end",
        gap: 10,
        align: "center",
        wrap: true,
      },
      children
    )
  }

  function meterWindow(provider: UsageProviderSnapshot, window: UsageWindow): UiNode {
    const tone = remainingTone(window.percentRemaining)
    const reset = window.resetAt !== null ? resetText(window.resetAt, now) : ""
    return ui.tooltip({ key: window.id, side: "top", align: "center", gap: 6 }, [
      ui.row(
        {
          key: "window",
          gap: 5,
          align: "center",
          label: windowHelp(provider, window, now),
        },
        [
          ui.text(WINDOW_LABELS[window.id], METER_WINDOW_LABEL, { key: "label" }),
          usageBar(window, now),
          ui.text(`${Math.round(window.percentRemaining)}%`, METER_WINDOW_PERCENT, {
            key: "value",
            color: TONE_COLOR[tone],
          }),
          reset ? ui.text(reset, METER_WINDOW_RESET, { key: "reset" }) : null,
        ]
      ),
      windowTooltip(provider, window, now),
    ])
  }

  function meterLoading(): UiNode {
    return ui.row(
      {
        key: "composer-meter",
        w: "full",
        minH: 18,
        justify: "end",
        gap: 5,
        align: "center",
      },
      [
        ui.icon("refresh", { key: "icon", size: 12, color: "text-muted", spin: true }),
        ui.text("Checking usage…", { key: "text", ...METER_MESSAGE }),
      ]
    )
  }

  function meterMessage(message: string, warning: boolean): UiNode {
    const color = warning ? "status-warning" : "text-muted"
    return ui.row(
      {
        key: "composer-meter",
        w: "full",
        minH: 18,
        justify: "end",
        gap: 5,
        align: "center",
        help: message,
        helpSide: "top",
      },
      [
        ui.icon("circle-exclamation", { key: "icon", size: 12, color }),
        ui.text(message, warning ? METER_WARNING : METER_MESSAGE, {
          key: "message",
          maxW: 270,
        }),
      ]
    )
  }

  function staleBadge(helpSide: "top" | "bottom"): UiNode {
    return ui.text("~", {
      key: "stale",
      size: 12,
      weight: "semibold",
      color: "status-warning",
      help: "Showing the last successful check.",
      helpSide,
    })
  }

  function loadingRow(size: number): UiNode {
    return ui.row({ key: "loading", gap: 6, align: "center" }, [
      ui.icon("refresh", { key: "icon", size: size + 1, color: "text-muted", spin: true }),
      ui.text("Checking usage…", { key: "text", size, color: "text-muted" }),
    ])
  }
})

function usageRing(window: UsageWindow, now: number, size: number): UiNode {
  const remaining = Math.max(0, Math.min(100, window.percentRemaining))
  const tone = TONE_COLOR[remainingTone(remaining)]
  const fraction = pacingFraction(window, now)
  const radius = 7.9
  const shapes: CanvasOp[] = [
    {
      kind: "circle",
      center: [12, 12],
      radius,
      stroke: "surface-4",
      strokeWidth: 2.8,
    },
  ]

  if (remaining >= 100) {
    shapes.push({
      kind: "circle",
      center: [12, 12],
      radius,
      stroke: tone,
      strokeWidth: 2.8,
    })
  } else if (remaining > 0) {
    shapes.push({
      kind: "path",
      d: ringArcPath(remaining, radius),
      stroke: tone,
      strokeWidth: 2.8,
      cap: "round",
    })
  }

  if (fraction !== undefined) {
    const angle = fraction * Math.PI * 2
    const sin = Math.sin(angle)
    const cos = Math.cos(angle)
    shapes.push({
      kind: "line",
      from: [12 + 4.4 * sin, 12 - 4.4 * cos],
      to: [12 + 10.2 * sin, 12 - 10.2 * cos],
      color: "text-strong",
      width: 1.8,
      cap: "round",
    })
  }

  return ui.canvas({ key: "ring", w: size, h: size, viewBox: [24, 24], shapes })
}

function usageBar(window: UsageWindow, now: number): UiNode {
  const width = 32
  const remaining = Math.max(0, Math.min(100, window.percentRemaining))
  const tone = TONE_COLOR[remainingTone(remaining)]
  const fillWidth = (remaining / 100) * width
  const fraction = pacingFraction(window, now)
  const shapes: CanvasOp[] = [
    {
      kind: "rect",
      rect: [0, 2, width, 4],
      radius: 2,
      fill: "surface-4",
    },
  ]

  if (fillWidth > 0) {
    shapes.push({
      kind: "rect",
      rect: [0, 2, fillWidth, 4],
      radius: Math.min(2, fillWidth / 2),
      fill: tone,
    })
  }

  if (fraction !== undefined) {
    const x = Math.max(0.9, Math.min(width - 0.9, fraction * width))
    shapes.push({
      kind: "line",
      from: [x, 0.5],
      to: [x, 7.5],
      color: "text-strong",
      width: 1.6,
      cap: "round",
    })
  }

  return ui.canvas({ key: "bar", w: width, h: 8, viewBox: [width, 8], shapes })
}

function ringArcPath(percent: number, radius: number) {
  const angle = (Math.max(0, Math.min(100, percent)) / 100) * Math.PI * 2
  const endX = 12 + radius * Math.sin(angle)
  const endY = 12 - radius * Math.cos(angle)
  const largeArc = percent > 50 ? 1 : 0
  return `M 12 ${12 - radius} A ${radius} ${radius} 0 ${largeArc} 1 ${endX.toFixed(3)} ${endY.toFixed(3)}`
}

function providerLabel(provider: UsageProviderId, short = false) {
  if (provider === "openai") return "OpenAI"
  return short ? "Go" : "OpenCode Go"
}

function providerById(snapshot: UsageSnapshot | undefined, provider: UsageProviderId) {
  return snapshot?.providers.find((candidate) => candidate.provider === provider)
}

function focusedProvider(snapshot: UsageSnapshot, active: UsageProviderId | undefined) {
  if (active) return providerById(snapshot, active)
  return snapshot.providers.find((provider) => provider.state === "ready") ?? snapshot.providers[0]
}

function orderedAll(snapshot: UsageSnapshot, active: UsageProviderId | undefined) {
  if (!active) return snapshot.providers
  return [
    ...snapshot.providers.filter((provider) => provider.provider === active),
    ...snapshot.providers.filter((provider) => provider.provider !== active),
  ]
}

function remainingTone(percentRemaining: number): UsageTone {
  if (percentRemaining < 20) return "danger"
  if (percentRemaining < 50) return "warning"
  return "success"
}

function pacingFraction(window: UsageWindow, now: number) {
  if (window.resetAt === null) return undefined
  const fraction = (window.resetAt - now) / WINDOW_LENGTH_MS[window.id]
  return fraction > 0 && fraction < 1 ? fraction : undefined
}

function windowTooltip(provider: UsageProviderSnapshot, window: UsageWindow, now: number): UiNode {
  const tone = remainingTone(window.percentRemaining)
  const percent = Math.round(window.percentRemaining)
  const reset = window.resetAt !== null ? `Resets in ${durationWords(window.resetAt, now)}.` : ""
  const pace = paceHelp(window, now)
  const lines: UiNode[] = [
    ui.row({ key: "heading", gap: 5, align: "center" }, [
      ui.text(providerLabel(provider.provider), TOOLTIP_PROVIDER, { key: "provider" }),
      ui.text(WINDOW_TITLES[window.id], TOOLTIP_TITLE, { key: "title" }),
    ]),
    ui.row({ key: "remaining", gap: 4, align: "center" }, [
      ui.text(`${percent}%`, { ...TOOLTIP_PERCENT, color: TONE_COLOR[tone] }, { key: "percent" }),
      ui.text("remaining", TOOLTIP_MUTED, { key: "remaining" }),
    ]),
  ]
  if (reset) lines.push(ui.text(reset, TOOLTIP_BODY, { key: "reset" }))
  if (pace) lines.push(ui.text(pace, TOOLTIP_DETAIL, { key: "pace" }))
  if (provider.stale) {
    lines.push(ui.text("Showing the last successful check.", TOOLTIP_WARNING, { key: "stale" }))
  }
  return ui.col({ key: "window-tip", gap: 3, maxW: 230 }, lines)
}

function paceHelp(window: UsageWindow, now: number) {
  const fraction = pacingFraction(window, now)
  if (fraction === undefined) return ""
  const percent = Math.round(window.percentRemaining)
  if (percent <= 0) return ""
  const pace = Math.round(fraction * 100)
  return percent - pace >= -2
    ? "Pace: on track to last until reset."
    : "Pace: may run out before reset."
}

function durationWords(resetAt: number, now: number) {
  const seconds = Math.max(0, Math.ceil((resetAt - now) / 1000))
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`
  if (seconds < 60 * 60) {
    const minutes = Math.ceil(seconds / 60)
    return `${minutes} minute${minutes === 1 ? "" : "s"}`
  }
  const hours = Math.floor(seconds / 3600)
  const days = Math.floor(hours / 24)
  const parts: string[] = []
  if (days > 0) {
    parts.push(`${days} day${days === 1 ? "" : "s"}`)
    const rest = hours % 24
    if (rest > 0) parts.push(`${rest} hour${rest === 1 ? "" : "s"}`)
    return parts.join(" ")
  }
  parts.push(`${hours} hour${hours === 1 ? "" : "s"}`)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (minutes > 0) parts.push(`${minutes} minute${minutes === 1 ? "" : "s"}`)
  return parts.join(" ")
}

function windowHelp(provider: UsageProviderSnapshot, window: UsageWindow, now: number) {
  const percent = Math.round(window.percentRemaining)
  const parts = [
    `${providerLabel(provider.provider)} ${WINDOW_TITLES[window.id]}: ${percent}% remaining`,
  ]
  if (window.resetAt !== null) parts.push(`resets in ${durationWords(window.resetAt, now)}`)
  const pace = paceHelp(window, now)
  if (pace) parts.push(pace)
  if (provider.stale) parts.push("Showing the last successful check")
  return `${parts.join(". ")}.`
}

function summaryHelp(provider: UsageProviderSnapshot) {
  const windows = provider.windows
    .map(
      (window) => `${WINDOW_TITLES[window.id]} ${Math.round(window.percentRemaining)}% remaining`
    )
    .join(", ")
  const parts = [`${providerLabel(provider.provider)}: ${windows}`]
  if (provider.stale) parts.push("Showing the last successful check")
  return `${parts.join(". ")}.`
}

function resetText(resetAt: number, now: number) {
  const seconds = Math.max(0, Math.ceil((resetAt - now) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 60 * 60) return `${Math.ceil(seconds / 60)}m`

  const hours = Math.floor(seconds / 3600)
  const days = Math.floor(hours / 24)
  if (days > 0) return `${days}d${hours % 24 ? `${hours % 24}h` : ""}`

  const minutes = Math.floor((seconds % 3600) / 60)
  return `${hours}h${minutes ? `${minutes}m` : ""}`
}

function updatedText(checkedAt: number | null, now: number) {
  if (checkedAt === null) return ""
  const seconds = Math.max(0, Math.round((now - checkedAt) / 1000))
  if (seconds < 60) return "Updated just now"

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `Updated ${minutes}m ago`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Updated ${hours}h ago`

  return `Updated ${Math.floor(hours / 24)}d ago`
}

function isUsageSnapshot(value: unknown): value is UsageSnapshot {
  if (!isRecord(value)) return false
  if (value.state !== "ready" && value.state !== "missing" && value.state !== "error") return false
  if (!Array.isArray(value.providers) || typeof value.stale !== "boolean") return false
  if (typeof value.message !== "string") return false
  if (value.checkedAt !== null && !isFiniteNumber(value.checkedAt)) return false

  return value.providers.every(isUsageProviderSnapshot)
}

function isUsageProviderSnapshot(value: unknown): value is UsageProviderSnapshot {
  if (!isRecord(value)) return false
  if (value.provider !== "openai" && value.provider !== "opencode-go") return false
  if (value.state !== "ready" && value.state !== "missing" && value.state !== "error") return false
  if (!Array.isArray(value.windows) || typeof value.stale !== "boolean") return false
  if (typeof value.message !== "string") return false

  return value.windows.every(
    (window) =>
      isRecord(window) &&
      (window.id === "five_hour" || window.id === "week" || window.id === "month") &&
      isFiniteNumber(window.percentRemaining) &&
      window.percentRemaining >= 0 &&
      window.percentRemaining <= 100 &&
      (window.resetAt === null || isFiniteNumber(window.resetAt))
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}
