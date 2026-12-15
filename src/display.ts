import type { UsageProviderId, UsageProviderSnapshot, UsageSnapshot, UsageWindow } from "./rpc.js"

export type SegmentRole = "muted" | "success" | "warning" | "error" | "marker" | "track"
type BarTone = Extract<SegmentRole, "success" | "warning" | "error">

export interface Segment {
  text: string
  role: SegmentRole
  background?: BarTone | "track"
}

interface Layout {
  barWidth: number
  reset: boolean
  shortLabels: boolean
  tight: boolean
}

const windowLength: Partial<Record<UsageWindow["id"], number>> = {
  five_hour: 5 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
  // Billing months vary in length; 30 days is close enough for pacing.
  month: 30 * 24 * 60 * 60_000,
}

const windowLabels: Record<UsageWindow["id"], string> = {
  five_hour: "5h",
  week: "7d",
  month: "30d",
}

const providerLabels: Record<UsageProviderId, { full: string; short: string }> = {
  openai: { full: "OpenAI", short: "GPT" },
  "opencode-go": { full: "Go", short: "Go" },
}

const layouts: Layout[] = [
  { barWidth: 10, reset: true, shortLabels: false, tight: false },
  { barWidth: 0, reset: true, shortLabels: false, tight: false },
  { barWidth: 0, reset: true, shortLabels: true, tight: false },
  { barWidth: 0, reset: true, shortLabels: true, tight: true },
  { barWidth: 0, reset: false, shortLabels: true, tight: false },
]
const partialBlocks = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"]

export function usageSegments(
  snapshot: UsageSnapshot | undefined,
  now: number,
  room: number,
  options: {
    compactFallback?: boolean
    activeProvider?: UsageProviderId
    focusActive?: boolean
  } = {}
): Segment[] {
  if (!snapshot) return [{ text: "Usage …", role: "muted" as const }]

  const active = options.activeProvider
  const current = active
    ? snapshot.providers.find((provider) => provider.provider === active)
    : undefined
  if (options.focusActive && current && current.state !== "ready") {
    const message = current.message || snapshot.message || "Usage unavailable"
    return [{ text: room > 0 ? message.slice(0, room) : message, role: "warning" as const }]
  }

  const ready = snapshot.providers.filter((provider) => provider.state === "ready")
  if (ready.length === 0) {
    const message = current?.message || snapshot.message || "Usage unavailable"
    return [{ text: room > 0 ? message.slice(0, room) : message, role: "warning" as const }]
  }

  const ordered = active
    ? [
        ...ready.filter((provider) => provider.provider === active),
        ...ready.filter((provider) => provider.provider !== active),
      ]
    : ready
  const groups = ordered.length > 1 ? [ordered, ordered.slice(0, 1)] : [ordered]
  const candidates = groups.flatMap((group) =>
    layouts.map((layout) => providerGroups(group, now, layout))
  )
  const selected = room > 0 ? candidates.find((candidate) => widthOf(candidate) <= room) : undefined
  if (options.compactFallback && !selected) return []

  const segments = selected ?? candidates.at(-1) ?? []
  return room > 0 ? fitSegments(segments, room) : segments
}

function providerGroups(
  providers: UsageProviderSnapshot[],
  now: number,
  layout: Layout
): Segment[] {
  return providers.flatMap((provider, index) => [
    ...(index > 0 ? [{ text: layout.tight ? "  " : " · ", role: "muted" as const }] : []),
    ...providerSegments(provider, now, layout),
  ])
}

function providerSegments(provider: UsageProviderSnapshot, now: number, layout: Layout): Segment[] {
  const label = providerLabels[provider.provider]
  const segments: Segment[] = [
    { text: layout.shortLabels ? label.short : label.full, role: "muted" },
    { text: " ", role: "muted" },
  ]

  provider.windows.forEach((window, index) => {
    if (index > 0) segments.push({ text: layout.tight ? "|" : " | ", role: "muted" })
    segments.push(...windowSegments(window, now, layout))
  })

  if (provider.stale) segments.push({ text: " ~", role: "warning" })
  return segments
}

function windowSegments(window: UsageWindow, now: number, layout: Layout): Segment[] {
  const name = windowLabels[window.id]
  const tone =
    window.percentRemaining < 20 ? "error" : window.percentRemaining < 50 ? "warning" : "success"
  const segments: Segment[] = [{ text: name, role: "muted" }]

  if (layout.barWidth > 0) {
    segments.push({ text: " ", role: "muted" }, ...barSegments(window, now, layout.barWidth, tone))
  }

  segments.push({
    text: `${layout.tight ? "" : " "}${Math.round(window.percentRemaining)}%`,
    role: tone,
  })

  const reset = layout.reset && window.resetAt !== null ? resetText(window.resetAt, now) : ""
  if (reset) segments.push({ text: `·${reset}`, role: "muted" })
  return segments
}

function barSegments(window: UsageWindow, now: number, width: number, tone: BarTone): Segment[] {
  const remaining = Math.max(0, Math.min(100, window.percentRemaining))
  const usedUnits = Math.ceil(((100 - remaining) / 100) * width * 8)
  const filledUnits = width * 8 - usedUnits
  const fullCells = Math.floor(filledUnits / 8)
  const partialUnits = filledUnits % 8
  const length = windowLength[window.id]
  const evenLeft =
    window.resetAt === null || length === undefined
      ? undefined
      : ((window.resetAt - now) / length) * 100
  const marker =
    evenLeft !== undefined && evenLeft > 0 && evenLeft < 100
      ? Math.max(0, Math.min(width - 1, Math.round((evenLeft / 100) * width)))
      : undefined

  return Array.from({ length: width }, (_, index) => {
    if (index === marker) {
      return {
        text: "┃",
        role: "marker" as const,
        background:
          index < fullCells || (index === fullCells && partialUnits >= 4) ? tone : "track",
      }
    }
    if (index < fullCells) return { text: "█", role: tone }
    if (index === fullCells && partialUnits > 0) {
      return {
        text: partialBlocks[partialUnits],
        role: tone,
        background: "track" as const,
      }
    }
    return { text: "█", role: "track" as const }
  })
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

function widthOf(segments: Segment[]) {
  return segments.reduce((width, segment) => width + segment.text.length, 0)
}

function fitSegments(segments: Segment[], room: number) {
  let remaining = room
  return segments.flatMap((segment) => {
    if (remaining <= 0) return []
    const text = segment.text.slice(0, remaining)
    remaining -= text.length
    return text ? [{ ...segment, text }] : []
  })
}
