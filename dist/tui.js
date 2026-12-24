// @bun
// src/tui.tsx
import { effect as _$effect } from "@opentui/solid";
import { insertNode as _$insertNode } from "@opentui/solid";
import { insert as _$insert } from "@opentui/solid";
import { setProp as _$setProp } from "@opentui/solid";
import { createElement as _$createElement } from "@opentui/solid";
import { createComponent as _$createComponent } from "@opentui/solid";
import { Plugin } from "@opencode/plugin/tui";
import { For, createSignal, onCleanup, onSettled } from "solid-js";

// src/display.ts
var windowLength = {
  five_hour: 5 * 60 * 60000,
  week: 7 * 24 * 60 * 60000,
  month: 30 * 24 * 60 * 60000
};
var windowLabels = {
  five_hour: "5h",
  week: "7d",
  month: "30d"
};
var providerLabels = {
  openai: { full: "OpenAI", short: "GPT" },
  "opencode-go": { full: "Go", short: "Go" }
};
var layouts = [
  { barWidth: 10, reset: true, shortLabels: false, tight: false },
  { barWidth: 0, reset: true, shortLabels: false, tight: false },
  { barWidth: 0, reset: true, shortLabels: true, tight: false },
  { barWidth: 0, reset: true, shortLabels: true, tight: true },
  { barWidth: 0, reset: false, shortLabels: true, tight: false }
];
var partialBlocks = ["", "\u258F", "\u258E", "\u258D", "\u258C", "\u258B", "\u258A", "\u2589"];
function usageSegments(snapshot, now, room, options = {}) {
  if (!snapshot)
    return [{ text: "Usage \u2026", role: "muted" }];
  const active = options.activeProvider;
  const current = active ? snapshot.providers.find((provider) => provider.provider === active) : undefined;
  if (options.focusActive && current && current.state !== "ready") {
    const message = current.message || snapshot.message || "Usage unavailable";
    return [{ text: room > 0 ? message.slice(0, room) : message, role: "warning" }];
  }
  const ready = snapshot.providers.filter((provider) => provider.state === "ready");
  if (ready.length === 0) {
    const message = current?.message || snapshot.message || "Usage unavailable";
    return [{ text: room > 0 ? message.slice(0, room) : message, role: "warning" }];
  }
  const ordered = active ? [
    ...ready.filter((provider) => provider.provider === active),
    ...ready.filter((provider) => provider.provider !== active)
  ] : ready;
  const groups = ordered.length > 1 ? [ordered, ordered.slice(0, 1)] : [ordered];
  const candidates = groups.flatMap((group) => layouts.map((layout) => providerGroups(group, now, layout)));
  const selected = room > 0 ? candidates.find((candidate) => widthOf(candidate) <= room) : undefined;
  if (options.compactFallback && !selected)
    return [];
  const segments = selected ?? candidates.at(-1) ?? [];
  return room > 0 ? fitSegments(segments, room) : segments;
}
function providerGroups(providers, now, layout) {
  return providers.flatMap((provider, index) => [
    ...index > 0 ? [{ text: layout.tight ? "  " : " \xB7 ", role: "muted" }] : [],
    ...providerSegments(provider, now, layout)
  ]);
}
function providerSegments(provider, now, layout) {
  const label = providerLabels[provider.provider];
  const segments = [
    { text: layout.shortLabels ? label.short : label.full, role: "muted" },
    { text: " ", role: "muted" }
  ];
  provider.windows.forEach((window, index) => {
    if (index > 0)
      segments.push({ text: layout.tight ? "|" : " | ", role: "muted" });
    segments.push(...windowSegments(window, now, layout));
  });
  if (provider.stale)
    segments.push({ text: " ~", role: "warning" });
  return segments;
}
function windowSegments(window, now, layout) {
  const name = windowLabels[window.id];
  const tone = window.percentRemaining < 20 ? "error" : window.percentRemaining < 50 ? "warning" : "success";
  const segments = [{ text: name, role: "muted" }];
  if (layout.barWidth > 0) {
    segments.push({ text: " ", role: "muted" }, ...barSegments(window, now, layout.barWidth, tone));
  }
  segments.push({
    text: `${layout.tight ? "" : " "}${Math.round(window.percentRemaining)}%`,
    role: tone
  });
  const reset = layout.reset && window.resetAt !== null ? resetText(window.resetAt, now) : "";
  if (reset)
    segments.push({ text: `\xB7${reset}`, role: "muted" });
  return segments;
}
function barSegments(window, now, width, tone) {
  const remaining = Math.max(0, Math.min(100, window.percentRemaining));
  const usedUnits = Math.ceil((100 - remaining) / 100 * width * 8);
  const filledUnits = width * 8 - usedUnits;
  const fullCells = Math.floor(filledUnits / 8);
  const partialUnits = filledUnits % 8;
  const length = windowLength[window.id];
  const evenLeft = window.resetAt === null || length === undefined ? undefined : (window.resetAt - now) / length * 100;
  const marker = evenLeft !== undefined && evenLeft > 0 && evenLeft < 100 ? Math.max(0, Math.min(width - 1, Math.round(evenLeft / 100 * width))) : undefined;
  return Array.from({ length: width }, (_, index) => {
    if (index === marker) {
      return {
        text: "\u2503",
        role: "marker",
        background: index < fullCells || index === fullCells && partialUnits >= 4 ? tone : "track"
      };
    }
    if (index < fullCells)
      return { text: "\u2588", role: tone };
    if (index === fullCells && partialUnits > 0) {
      return {
        text: partialBlocks[partialUnits],
        role: tone,
        background: "track"
      };
    }
    return { text: "\u2588", role: "track" };
  });
}
function resetText(resetAt, now) {
  const seconds = Math.max(0, Math.ceil((resetAt - now) / 1000));
  if (seconds < 60)
    return `${seconds}s`;
  if (seconds < 60 * 60)
    return `${Math.ceil(seconds / 60)}m`;
  const hours = Math.floor(seconds / 3600);
  const days = Math.floor(hours / 24);
  if (days > 0)
    return `${days}d${hours % 24 ? `${hours % 24}h` : ""}`;
  const minutes = Math.floor(seconds % 3600 / 60);
  return `${hours}h${minutes ? `${minutes}m` : ""}`;
}
function widthOf(segments) {
  return segments.reduce((width, segment) => width + segment.text.length, 0);
}
function fitSegments(segments, room) {
  let remaining = room;
  return segments.flatMap((segment) => {
    if (remaining <= 0)
      return [];
    const text = segment.text.slice(0, remaining);
    remaining -= text.length;
    return text ? [{ ...segment, text }] : [];
  });
}

// src/rpc.ts
import { Rpc } from "@opencode/plugin/rpc";
var REFRESH_COOLDOWN_MS = 30000;
var UsageRpc = Rpc.define({
  id: "opencode-usage",
  methods: {
    snapshot: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false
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
                      resetAt: { type: ["number", "null"] }
                    },
                    required: ["id", "percentRemaining", "resetAt"],
                    additionalProperties: false
                  }
                },
                stale: { type: "boolean" },
                message: { type: "string" }
              },
              required: ["provider", "state", "windows", "stale", "message"],
              additionalProperties: false
            }
          },
          state: { type: "string", enum: ["ready", "missing", "error"] },
          checkedAt: { type: ["number", "null"] },
          stale: { type: "boolean" },
          message: { type: "string" }
        },
        required: ["providers", "state", "checkedAt", "stale", "message"],
        additionalProperties: false
      }
    }
  },
  events: {}
});
function isUsageSnapshot(value) {
  if (!isRecord(value))
    return false;
  if (value.state !== "ready" && value.state !== "missing" && value.state !== "error")
    return false;
  if (!Array.isArray(value.providers) || typeof value.stale !== "boolean")
    return false;
  if (typeof value.message !== "string")
    return false;
  if (value.checkedAt !== null && !isFiniteNumber(value.checkedAt))
    return false;
  return value.providers.every(isUsageProviderSnapshot);
}
function isUsageProviderSnapshot(value) {
  if (!isRecord(value))
    return false;
  if (value.provider !== "openai" && value.provider !== "opencode-go")
    return false;
  if (value.state !== "ready" && value.state !== "missing" && value.state !== "error")
    return false;
  if (!Array.isArray(value.windows) || typeof value.stale !== "boolean")
    return false;
  if (typeof value.message !== "string")
    return false;
  return value.windows.every((window) => isRecord(window) && (window.id === "five_hour" || window.id === "week" || window.id === "month") && isFiniteNumber(window.percentRemaining) && window.percentRemaining >= 0 && window.percentRemaining <= 100 && (window.resetAt === null || isFiniteNumber(window.resetAt)));
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// src/tui.tsx
var tui_default = Plugin.define({
  id: "opencode-usage.tui",
  setup(context) {
    const stopPrompt = context.ui.slot({
      append: "prompt.footer",
      render: (input) => input.sessionID ? _$createComponent(QuotaLine, {
        get sessionID() {
          return input.sessionID;
        }
      }) : null
    });
    const stopHome = context.ui.slot({
      append: "home.footer.status",
      render: () => _$createComponent(QuotaLine, {})
    });
    return () => {
      stopPrompt();
      stopHome();
    };
    function QuotaLine(props) {
      const [snapshot, setSnapshot] = createSignal();
      const [room, setRoom] = createSignal(0);
      const [now, setNow] = createSignal(Date.now());
      let pending = false;
      let disposed = false;
      let refreshAfter = 0;
      let refreshTimer;
      const refresh = async () => {
        if (pending)
          return;
        pending = true;
        try {
          const result = await context.client.rpc(UsageRpc).snapshot({});
          if (!isUsageSnapshot(result))
            throw new Error("Invalid usage snapshot");
          if (!disposed) {
            setSnapshot(result);
            setNow(Date.now());
          }
        } catch {
          if (!disposed && snapshot()?.state === "ready") {
            setSnapshot((previous) => previous ? {
              ...previous,
              stale: true,
              providers: previous.providers.map((provider) => provider.state === "ready" ? {
                ...provider,
                stale: true
              } : provider)
            } : previous);
          } else if (!disposed && !snapshot()) {
            setSnapshot({
              providers: [],
              state: "error",
              checkedAt: null,
              stale: false,
              message: "Usage unavailable"
            });
          }
        } finally {
          pending = false;
          if (!disposed && refreshAfter > 0) {
            const value = snapshot();
            clearTimeout(refreshTimer);
            if (value?.state === "ready" && !value.stale && value.checkedAt !== null && value.checkedAt < refreshAfter) {
              refreshTimer = setTimeout(() => void refresh(), Math.max(1000, value.checkedAt + REFRESH_COOLDOWN_MS + 100 - Date.now()));
            } else {
              refreshAfter = 0;
            }
          }
        }
      };
      let stopEvents = [];
      let timer;
      let usageTimer;
      onSettled(() => {
        refresh();
        const refreshAfterExecution = (event) => {
          if (event.data.sessionID !== props.sessionID)
            return;
          refreshAfter = Date.now();
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => void refresh(), 1000);
        };
        stopEvents = [context.data.on("session.execution.succeeded", refreshAfterExecution), context.data.on("session.execution.failed", refreshAfterExecution), context.data.on("session.execution.interrupted", refreshAfterExecution)];
        timer = setInterval(() => setNow(Date.now()), 60000);
        usageTimer = setInterval(() => void refresh(), 5 * 60000);
      });
      onCleanup(() => {
        disposed = true;
        if (timer)
          clearInterval(timer);
        if (usageTimer)
          clearInterval(usageTimer);
        clearTimeout(refreshTimer);
        stopEvents.forEach((stop) => stop());
      });
      const theme = context.theme;
      const color = (role) => {
        if (role === "success")
          return theme.text.feedback.success.base;
        if (role === "warning")
          return theme.text.feedback.warning.base;
        if (role === "error")
          return theme.text.feedback.error.base;
        if (role === "marker")
          return theme.background.base;
        if (role === "track")
          return theme.text.muted;
        return theme.text.muted;
      };
      const activeProvider = () => {
        const providerID = context.ui.model.current()?.providerID;
        if (providerID === "opencode-go")
          return "opencode-go";
        if (providerID === "openai")
          return "openai";
        return;
      };
      const segments = () => usageSegments(snapshot(), now(), room(), {
        compactFallback: props.sessionID !== undefined,
        activeProvider: activeProvider(),
        focusActive: props.sessionID !== undefined
      });
      const segmentStyle = (segment) => ({
        fg: color(segment.role),
        ...segment.background ? {
          bg: segment.background === "track" ? theme.text.muted : color(segment.background)
        } : {}
      });
      return (() => {
        var _el$ = _$createElement("box"), _el$2 = _$createElement("text");
        _$insertNode(_el$, _el$2);
        _$setProp(_el$, "flexDirection", "row");
        _$setProp(_el$, "justifyContent", "flex-end");
        _$setProp(_el$, "flexGrow", 1000);
        _$setProp(_el$, "flexShrink", 1);
        _$setProp(_el$, "flexBasis", 0);
        _$setProp(_el$, "minWidth", 0);
        _$setProp(_el$, "overflow", "hidden");
        _$setProp(_el$, "onSizeChange", function() {
          const width = Math.max(0, this.width - 1);
          queueMicrotask(() => setRoom(width));
        });
        _$setProp(_el$2, "wrapMode", "none");
        _$setProp(_el$2, "selectable", false);
        _$setProp(_el$2, "flexShrink", 0);
        _$insert(_el$2, _$createComponent(For, {
          get each() {
            return segments();
          },
          children: (segment) => (() => {
            var _el$3 = _$createElement("span");
            _$insert(_el$3, () => segment.text);
            _$effect((_$p) => _$setProp(_el$3, "style", segmentStyle(segment), _$p));
            return _el$3;
          })()
        }));
        return _el$;
      })();
    }
  }
});
export {
  tui_default as default
};
