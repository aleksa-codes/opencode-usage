import { Rpc } from "@opencode/plugin/rpc"

export const REFRESH_COOLDOWN_MS = 30_000

export type UsageProviderId = "openai" | "opencode-go"
export type UsageWindowId = "five_hour" | "week" | "month"

export interface UsageWindow {
  id: UsageWindowId
  percentRemaining: number
  resetAt: number | null
}

export interface UsageProviderSnapshot {
  provider: UsageProviderId
  state: "ready" | "missing" | "error"
  windows: UsageWindow[]
  stale: boolean
  message: string
}

export interface UsageSnapshot {
  providers: UsageProviderSnapshot[]
  state: "ready" | "missing" | "error"
  checkedAt: number | null
  stale: boolean
  message: string
}

export const UsageRpc = Rpc.define({
  id: "opencode-usage",
  methods: {
    snapshot: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          providers: {
            type: "array",
            items: {
              type: "object",
              properties: {
                provider: { type: "string", enum: ["openai", "opencode-go"] },
                state: { type: "string", enum: ["ready", "missing", "error"] },
                windows: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string", enum: ["five_hour", "week", "month"] },
                      percentRemaining: { type: "number", minimum: 0, maximum: 100 },
                      resetAt: { type: ["number", "null"] },
                    },
                    required: ["id", "percentRemaining", "resetAt"],
                    additionalProperties: false,
                  },
                },
                stale: { type: "boolean" },
                message: { type: "string" },
              },
              required: ["provider", "state", "windows", "stale", "message"],
              additionalProperties: false,
            },
          },
          state: { type: "string", enum: ["ready", "missing", "error"] },
          checkedAt: { type: ["number", "null"] },
          stale: { type: "boolean" },
          message: { type: "string" },
        },
        required: ["providers", "state", "checkedAt", "stale", "message"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})

export function isUsageSnapshot(value: unknown): value is UsageSnapshot {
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
