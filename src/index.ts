import { Plugin } from "@opencode/plugin"
import {
  REFRESH_COOLDOWN_MS,
  UsageRpc,
  type UsageProviderId,
  type UsageProviderSnapshot,
  type UsageSnapshot,
  type UsageWindow,
  type UsageWindowId,
} from "./rpc.js"

const OPENAI_INTEGRATIONS = ["openai", "codex", "chatgpt"] as const
const OPENCODE_INTEGRATIONS = ["opencode", "opencode-go"] as const
const OPENAI_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
const GO_USAGE_PATH = "/zen/go/v1/usage"
const GO_USAGE_FALLBACK_PATH = "/inference/go/v1/usage"
const USER_AGENT = "OpenCode-Usage/1.2.0"
const ERROR_RETRY_MS = 5 * 60_000
const REQUEST_TIMEOUT_MS = 8_000
const PROVIDERS: readonly UsageProviderId[] = ["openai", "opencode-go"]
const WINDOW_MS: Record<UsageWindowId, number> = {
  five_hour: 5 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
  month: 30 * 24 * 60 * 60_000,
}

interface ProviderFetch {
  snapshot: UsageProviderSnapshot
  retryAfterMs: number
}

interface ProviderCache {
  snapshot?: UsageProviderSnapshot
  nextCheckAt: number
  checkedAt: number
  inFlight?: Promise<ProviderFetch>
}

class UsageFetchError extends Error {
  constructor(
    message: string,
    readonly userMessage: string,
    readonly retryAfterMs = 0
  ) {
    super(message)
    this.name = "UsageFetchError"
  }
}

export default Plugin.define({
  id: "opencode-usage",
  async setup(ctx) {
    const caches: Record<UsageProviderId, ProviderCache> = {
      openai: { nextCheckAt: 0, checkedAt: 0 },
      "opencode-go": { nextCheckAt: 0, checkedAt: 0 },
    }
    let inFlight: Promise<UsageSnapshot> | undefined

    const registration = await ctx.rpc.register(UsageRpc, {
      snapshot: async () => {
        if (inFlight) return inFlight

        const request = refresh()
        inFlight = request
        try {
          return await request
        } finally {
          if (inFlight === request) inFlight = undefined
        }
      },
    })

    return () => registration.dispose()

    async function refresh(): Promise<UsageSnapshot> {
      const results = await Promise.all(PROVIDERS.map((provider) => refreshProvider(provider)))
      return combine(results.map((result) => result.snapshot))
    }

    async function refreshProvider(provider: UsageProviderId): Promise<ProviderFetch> {
      const cache = caches[provider]
      if (cache.inFlight) return cache.inFlight
      if (cache.snapshot && Date.now() < cache.nextCheckAt) {
        return { snapshot: cache.snapshot, retryAfterMs: 0 }
      }

      const request = fetchProvider(provider, cache.snapshot)
      cache.inFlight = request
      try {
        const result = await request
        cache.snapshot = result.snapshot
        cache.checkedAt = Date.now()
        cache.nextCheckAt =
          Date.now() +
          (result.snapshot.state === "ready"
            ? REFRESH_COOLDOWN_MS
            : Math.max(ERROR_RETRY_MS, result.retryAfterMs))
        return result
      } finally {
        if (cache.inFlight === request) cache.inFlight = undefined
      }
    }

    function combine(providers: UsageProviderSnapshot[]): UsageSnapshot {
      const ready = providers.filter((provider) => provider.state === "ready")
      const error = providers.find((provider) => provider.state === "error")
      const checkedAt = Math.max(caches.openai.checkedAt, caches["opencode-go"].checkedAt) || null

      return {
        providers,
        state: ready.length > 0 ? "ready" : error ? "error" : "missing",
        checkedAt,
        stale: providers.some((provider) => provider.stale),
        message:
          ready.length > 0
            ? ""
            : (error?.message ?? "Sign in with OpenAI or OpenCode to show usage"),
      }
    }

    async function fetchProvider(
      provider: UsageProviderId,
      previous: UsageProviderSnapshot | undefined
    ): Promise<ProviderFetch> {
      try {
        return provider === "openai" ? await fetchOpenAI() : await fetchGo()
      } catch (error) {
        return failedProvider(provider, previous, error)
      }
    }

    async function fetchOpenAI(): Promise<ProviderFetch> {
      const auth = await readOpenAIAuth()
      if (!auth) {
        return {
          snapshot: {
            provider: "openai",
            state: "missing",
            windows: [],
            stale: false,
            message: "Sign in with OpenAI to show usage",
          },
          retryAfterMs: 0,
        }
      }

      const response = await fetch(OPENAI_USAGE_URL, {
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          "User-Agent": USER_AGENT,
          ...(auth.accountId ? { "ChatGPT-Account-Id": auth.accountId } : {}),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })

      if (!response.ok) {
        await discard(response)
        if (response.status === 401) {
          throw new UsageFetchError("OpenAI sign-in expired", "Reconnect OpenAI to show usage")
        }
        const retryAfterMs =
          response.status === 429 ? parseRetryAfter(response.headers.get("retry-after")) : 0
        throw new UsageFetchError(
          `Usage request failed (${response.status})`,
          "OpenAI usage is temporarily unavailable",
          retryAfterMs
        )
      }

      const body: unknown = await response.json()
      const windows = parseOpenAIWindows(body, Date.now())
      if (windows.length === 0) throw new Error("No quota windows returned")

      return {
        snapshot: { provider: "openai", state: "ready", windows, stale: false, message: "" },
        retryAfterMs: 0,
      }
    }

    async function fetchGo(): Promise<ProviderFetch> {
      const auth = await readGoAuth()
      if (!auth) {
        return {
          snapshot: {
            provider: "opencode-go",
            state: "missing",
            windows: [],
            stale: false,
            message: "Sign in with OpenCode to show Go usage",
          },
          retryAfterMs: 0,
        }
      }

      const headers = {
        Authorization: `Bearer ${auth.token}`,
        "User-Agent": USER_AGENT,
        ...(auth.orgID ? { "x-opencode-org-id": auth.orgID } : {}),
      }
      const response = await fetchGoUsage(auth.origin, headers)

      if (response.status === 403) {
        await discard(response)
        return {
          snapshot: {
            provider: "opencode-go",
            state: "missing",
            windows: [],
            stale: false,
            message: "OpenCode Go is not active",
          },
          retryAfterMs: ERROR_RETRY_MS,
        }
      }

      if (!response.ok) {
        await discard(response)
        if (response.status === 401) {
          throw new UsageFetchError(
            "OpenCode sign-in expired",
            "Reconnect OpenCode to show Go usage"
          )
        }
        const retryAfterMs =
          response.status === 429 ? parseRetryAfter(response.headers.get("retry-after")) : 0
        throw new UsageFetchError(
          `Usage request failed (${response.status})`,
          "OpenCode Go usage is temporarily unavailable",
          retryAfterMs
        )
      }

      const body: unknown = await response.json()
      const windows = parseGoWindows(body)
      if (windows.length === 0) throw new Error("No quota windows returned")

      return {
        snapshot: {
          provider: "opencode-go",
          state: "ready",
          windows,
          stale: false,
          message: "",
        },
        retryAfterMs: 0,
      }
    }

    async function readOpenAIAuth() {
      const { data } = await ctx.integration.list()
      const available = new Set(data.map((integration) => integration.id))

      for (const id of OPENAI_INTEGRATIONS) {
        if (!available.has(id)) continue
        const connection = await ctx.integration.connection.active(id)
        if (connection?.type !== "credential") continue

        const credential = await ctx.integration.connection.resolve(connection)
        if (credential?.type !== "oauth") continue

        return {
          accessToken: credential.access,
          accountId: accountIdFromToken(credential.access),
        }
      }

      return undefined
    }

    async function readGoAuth() {
      const { data } = await ctx.integration.list()
      const available = new Set(data.map((integration) => integration.id))

      for (const id of OPENCODE_INTEGRATIONS) {
        if (!available.has(id)) continue
        const connection = await ctx.integration.connection.active(id)
        if (!connection) continue

        const credential = await ctx.integration.connection.resolve(connection)
        if (!credential || credential.type === "external") continue

        const token = credential.type === "oauth" ? credential.access : credential.key
        const orgID =
          typeof credential.metadata?.orgID === "string" ? credential.metadata.orgID : undefined
        const server =
          typeof credential.metadata?.server === "string"
            ? credential.metadata.server
            : "https://opencode.ai/console"

        return { token, orgID, origin: new URL(server).origin }
      }

      return undefined
    }
  },
})

async function discard(response: Response) {
  // Best effort: an unconsumed error body can keep its connection open.
  await response.body?.cancel().catch(() => undefined)
}

async function fetchGoUsage(origin: string, headers: Record<string, string>) {
  const response = await fetch(`${origin}${GO_USAGE_PATH}`, {
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status !== 404) return response

  await discard(response)
  return fetch(`${origin}${GO_USAGE_FALLBACK_PATH}`, {
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

function failedProvider(
  provider: UsageProviderId,
  previous: UsageProviderSnapshot | undefined,
  error: unknown
): ProviderFetch {
  const failureName = error instanceof Error ? error.name : "UnknownError"
  console.warn(`[opencode-usage] ${provider} quota refresh failed (${failureName})`)

  const userMessage =
    error instanceof UsageFetchError
      ? error.userMessage
      : provider === "openai"
        ? "OpenAI usage is temporarily unavailable"
        : "OpenCode Go usage is temporarily unavailable"

  return {
    snapshot:
      previous?.state === "ready"
        ? { ...previous, stale: true, message: "Showing the last successful check" }
        : {
            provider,
            state: "error",
            windows: [],
            stale: false,
            message: userMessage,
          },
    retryAfterMs: error instanceof UsageFetchError ? error.retryAfterMs : 0,
  }
}

function accountIdFromToken(token: string) {
  const encoded = token.split(".")[1]
  if (!encoded) return undefined

  try {
    const base64 = encoded.replace(/-/gu, "+").replace(/_/gu, "/")
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")
    const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0))
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isRecord(payload)) return undefined

    const auth = payload["https://api.openai.com/auth"]
    if (!isRecord(auth) || typeof auth.chatgpt_account_id !== "string") return undefined
    return auth.chatgpt_account_id
  } catch {
    return undefined
  }
}

function parseOpenAIWindows(body: unknown, now: number): UsageWindow[] {
  if (!isRecord(body) || !isRecord(body.rate_limit)) return []

  return [body.rate_limit.primary_window, body.rate_limit.secondary_window]
    .flatMap((value) => {
      if (!isRecord(value) || typeof value.limit_window_seconds !== "number") return []

      const id: UsageWindow["id"] | undefined =
        value.limit_window_seconds === 18_000
          ? "five_hour"
          : value.limit_window_seconds === 604_800
            ? "week"
            : undefined
      if (!id || typeof value.used_percent !== "number" || !Number.isFinite(value.used_percent)) {
        return []
      }

      const resetAt =
        typeof value.reset_at === "number" && Number.isFinite(value.reset_at) && value.reset_at > 0
          ? value.reset_at * 1000
          : typeof value.reset_after_seconds === "number" &&
              Number.isFinite(value.reset_after_seconds) &&
              value.reset_after_seconds > 0
            ? now + value.reset_after_seconds * 1000
            : null

      return [
        {
          id,
          percentRemaining: Math.max(0, Math.min(100, 100 - value.used_percent)),
          resetAt,
        },
      ]
    })
    .sort((left, right) => WINDOW_MS[left.id] - WINDOW_MS[right.id])
}

function parseGoWindows(body: unknown): UsageWindow[] {
  if (!isRecord(body) || !isRecord(body.usage)) return []
  const usage = body.usage

  return (
    [
      ["five_hour", "rolling"],
      ["week", "weekly"],
      ["month", "monthly"],
    ] as const
  )
    .flatMap(([id, key]) => {
      const value = usage[key]
      if (!isRecord(value)) return []
      if (typeof value.percent !== "number" || !Number.isFinite(value.percent)) return []

      const resetAt =
        typeof value.resetsAt === "string"
          ? Date.parse(value.resetsAt)
          : typeof value.resetsAt === "number" && Number.isFinite(value.resetsAt)
            ? value.resetsAt
            : null

      return [
        {
          id,
          percentRemaining: Math.max(0, Math.min(100, 100 - value.percent)),
          resetAt: resetAt !== null && Number.isFinite(resetAt) ? resetAt : null,
        },
      ]
    })
    .sort((left, right) => WINDOW_MS[left.id] - WINDOW_MS[right.id])
}

function parseRetryAfter(value: string | null) {
  if (!value) return 0
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
