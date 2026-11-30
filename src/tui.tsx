/**
 * Model Picker - collapsible by provider + scrollbar
 *
 * Open: /models or ctrl+m
 * Keys: up/down move, left/right/space fold, a expand all, A fold all,
 * / search, enter select, esc close
 */
import { Plugin } from "@opencode/plugin/tui"
import { For, Show, createMemo, createSignal } from "solid-js"

const ROUTE = "opencode-model-picker"

export default Plugin.define({
  id: "opencode.model-picker",
  setup(ctx) {
    const [collapsed, setCollapsed] = createSignal(new Set())
    const [cursor, setCursor] = createSignal(0)
    const [query, setQuery] = createSignal("")
    const [searching, setSearching] = createSignal(false)
    const [status, setStatus] = createSignal("")
    const [ready, setReady] = createSignal(false)

    const location = () => ctx.location ?? ctx.data.location.default()

    const refresh = async () => {
      const loc = location()
      try {
        await Promise.all([
          ctx.data.location.model.sync(loc),
          ctx.data.location.provider.sync(loc),
          ctx.data.location.config?.sync?.(loc),
        ])
        setReady(true)
      } catch (err) {
        setStatus("Load failed: " + (err?.message ?? err))
      }
    }
    refresh()

    const providers = () => ctx.data.location.provider.list(location()) ?? []
    const models = () =>
      (ctx.data.location.model.list(location()) ?? []).filter((m) => m.status !== "deprecated")
    const providerName = (id) => providers().find((p) => p.id === id)?.name ?? id
    const current = () => ctx.ui.model.current()
    const isCurrent = (m) =>
      current()?.providerID === m.providerID && current()?.modelID === m.id

    const rows = createMemo(() => {
      const q = query().trim().toLowerCase()
      const groups = new Map()
      for (const m of models()) {
        if (!groups.has(m.providerID)) groups.set(m.providerID, [])
        groups.get(m.providerID).push(m)
      }
      const out = []
      for (const [pid, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        const matched = q
          ? list.filter(
            (m) =>
              String(m.id).toLowerCase().includes(q) ||
              String(m.name ?? "").toLowerCase().includes(q) ||
              pid.toLowerCase().includes(q),
          )
          : list
        if (q) {
          for (const m of matched) out.push({ kind: "model", model: m, provider: pid })
          continue
        }
        const isCollapsed = collapsed().has(pid)
        out.push({
          kind: "header",
          provider: pid,
          label: providerName(pid),
          count: matched.length,
          collapsed: isCollapsed,
        })
        if (!isCollapsed) for (const m of matched) out.push({ kind: "model", model: m, provider: pid })
      }
      return out
    })

    function toggle(pid) {
      setCollapsed((prev) => {
        const next = new Set(prev)
        next.has(pid) ? next.delete(pid) : next.add(pid)
        return next
      })
    }
    function move(delta) {
      const len = rows().length
      if (len === 0) return
      setCursor((c) => Math.min(len - 1, Math.max(0, c + delta)))
    }
    function toggleAtCursor() {
      const row = rows()[cursor()]
      if (row) toggle(row.provider)
    }

    const parseJsonc = (raw) =>
      typeof Bun.JSONC?.parse === "function" ? Bun.JSONC.parse(raw) : JSON.parse(raw)

    async function apply(m) {
      const ref = m.providerID + "/" + m.id
      const loc = location()
      try {
        const home = process.env.USERPROFILE ?? process.env.HOME ?? ""
        const dir = home + "/.config/opencode"
        const jsonc = dir + "/opencode.jsonc"
        const json = dir + "/opencode.json"
        let path = jsonc
        let raw = null
        try {
          raw = await Bun.file(jsonc).text()
        } catch {
          path = json
          raw = await Bun.file(json).text()
        }
        const cfg = parseJsonc(raw)
        cfg.model = { providerID: m.providerID, model: m.id }
        await Bun.write(path, JSON.stringify(cfg, null, 2) + "\n")

        // 若当前工作目录（如 C:\Windows\system32 或项目目录）存在更高优先级的 opencode.json(c) 覆盖了 model，一并更新
        const docs = ctx.data.location.config?.list?.(loc) ?? []
        const normGlobalDir = dir.replace(/\\/g, "/").toLowerCase()
        for (const doc of docs) {
          if (doc?.type !== "document" || !doc.path || doc.info?.model === undefined) continue
          const normDocPath = String(doc.path).replace(/\\/g, "/").toLowerCase()
          if (normDocPath.startsWith(normGlobalDir + "/")) continue
          try {
            const docRaw = await Bun.file(doc.path).text()
            const docCfg = parseJsonc(docRaw)
            docCfg.model = { providerID: m.providerID, model: m.id }
            await Bun.write(doc.path, JSON.stringify(docCfg, null, 2) + "\n")
          } catch {}
        }

        // 同步写入 state/model.json 的 recent 首位
        try {
          const statePath = home + "/.local/state/opencode/model.json"
          const stateRaw = await Bun.file(statePath).text()
          const state = JSON.parse(stateRaw)
          const entry = { providerID: m.providerID, modelID: m.id }
          const prev = Array.isArray(state.recent) ? state.recent : []
          state.recent = [
            entry,
            ...prev.filter((x) => !(x.providerID === entry.providerID && x.modelID === entry.modelID)),
          ].slice(0, 20)
          await Bun.write(statePath, JSON.stringify(state))
        } catch {}

        // 通知服务端热重载配置并刷新 TUI 内存缓存（无需重启 opencode）
        try {
          await ctx.client?.location?.reload?.()
        } catch {}
        try {
          ctx.data.location.config?.invalidate?.(loc)
          await ctx.data.location.config?.sync?.(loc)
        } catch {}

        // 如果是从已有会话打开的，同步实时切换当前会话的模型
        if (returnRoute.type === "session" && returnRoute.sessionID) {
          try {
            await ctx.client?.session?.switchModel?.({
              sessionID: returnRoute.sessionID,
              model: { providerID: m.providerID, id: m.id },
            })
            ctx.data.session?.invalidate?.(returnRoute.sessionID)
            await ctx.data.session?.sync?.(returnRoute.sessionID)
          } catch {}
        }

        setStatus("Switched model: " + ref)
        ctx.ui.toast.show({ message: "Model -> " + ref, variant: "success" })
        closePicker()
      } catch (err) {
        setStatus("Error: " + (err?.message ?? err))
        ctx.ui.toast.show({ message: String(err?.message ?? err), variant: "error" })
      }
    }

    function submit() {
      const row = rows()[cursor()]
      if (!row) return
      if (row.kind === "header") {
        toggle(row.provider)
        return
      }
      apply(row.model)
    }

    function Picker() {
      const theme = () => ctx.theme
      return (
        <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={1} paddingRight={1}>
          <box flexDirection="row" gap={1} flexShrink={0}>
            <text fg={theme().text.base} attributes={1}>
              Model Picker (grouped by provider)
            </text>
            <text fg={theme().text.muted}>
              {searching() ? "/ " + (query() || "...") : models().length + " models, " + rows().length + " rows"}
            </text>
            <text fg={theme().text.muted}>
              up/down Move . left/right/space Fold . a Expand all . A Collapse all . / Search . enter Select . esc Exit
            </text>
          </box>

          <scrollbox
            flexGrow={1}
            flexShrink={1}
            minHeight={0}
            scrollbarOptions={{ visible: true }}
            contentOptions={{ minHeight: 0 }}
          >
            <For each={rows()}>
              {(row, index) => (
                <Show
                  when={row.kind === "header"}
                  fallback={
                    <box
                      backgroundColor={cursor() === index() ? theme().background.action.primary.focused : undefined}
                      onMouseUp={() => {
                        setCursor(index())
                        submit()
                      }}
                    >
                      <text fg={cursor() === index() ? theme().text.action.primary.focused : theme().text.base}>
                        {"  "}
                        {row.model?.name ?? row.model?.id}
                        {isCurrent(row.model) ? "  *" : ""}
                      </text>
                    </box>
                  }
                >
                  <box
                    paddingTop={index() === 0 ? 0 : 1}
                    onMouseUp={() => {
                      setCursor(index())
                      toggle(row.provider)
                    }}
                  >
                    <text fg={theme().hue.accent[200]} attributes={1}>
                      {row.collapsed ? ">" : "v"} {row.label} ({row.count})
                    </text>
                  </box>
                </Show>
              )}
            </For>
          </scrollbox>

          <Show when={status()}>
            <box flexShrink={0}>
              <text fg={theme().text.feedback.success.base}>{status()}</text>
            </box>
          </Show>
          <Show when={!ready() && !status()}>
            <box flexShrink={0}>
              <text fg={theme().text.muted}>Loading models...</text>
            </box>
          </Show>
        </box>
      )
    }

    ctx.ui.router.register({
      name: ROUTE,
      render: () => <Picker />,
    })

    const onRoute = () => {
      const r = ctx.ui.router.current()
      return r?.type === "plugin" && r.name === ROUTE
    }

    let returnRoute = { type: "home" }
    const rememberRoute = () => {
      const r = ctx.ui.router.current()
      if (!r || r.type === "plugin") return
      returnRoute =
        r.type === "session" ? { type: "session", sessionID: r.sessionID } : { type: "home" }
    }
    const closePicker = () => ctx.ui.router.navigate(returnRoute)

    function openPicker() {
      setCursor(0)
      setQuery("")
      setSearching(false)
      setStatus("")
      rememberRoute()
      refresh()
      ctx.ui.router.navigate({ type: "plugin", name: ROUTE })
    }

    const commandList = [
      // 覆盖内置 Switch model (model.list)，隐藏面板中的重复选择器，并让 ctrl+x m 也打开本插件
      {
        id: "model.list",
        title: "Model Picker (grouped by provider)",
        group: "Agent",
        run: openPicker,
      },
      {
        id: "opencode.model-picker.open",
        title: "Model Picker (grouped by provider)",
        group: "Agent",
        bind: "ctrl+m",
        palette: true,
        suggested: true,
        slash: { name: "models", aliases: ["mp"] },
        run: openPicker,
      },
      {
        id: "opencode.model-picker.close",
        title: "Close model picker",
        bind: "escape",
        enabled: onRoute,
        run() {
          closePicker()
          return true
        },
      },
      { id: "opencode.model-picker.up", bind: "up", enabled: onRoute, run: () => move(-1) },
      { id: "opencode.model-picker.down", bind: "down", enabled: onRoute, run: () => move(1) },
      { id: "opencode.model-picker.left", bind: "left", enabled: onRoute, run: toggleAtCursor },
      { id: "opencode.model-picker.right", bind: "right", enabled: onRoute, run: toggleAtCursor },
      { id: "opencode.model-picker.space", bind: "space", enabled: onRoute, run: toggleAtCursor },
      { id: "opencode.model-picker.enter", bind: "return", enabled: onRoute, run: submit },
      {
        id: "opencode.model-picker.expand-all",
        bind: "a",
        enabled: onRoute,
        run: () => setCollapsed(new Set()),
      },
      {
        id: "opencode.model-picker.fold-all",
        bind: "shift+a",
        enabled: onRoute,
        run: () => setCollapsed(new Set(models().map((m) => m.providerID))),
      },
      {
        id: "opencode.model-picker.search",
        bind: "/",
        enabled: onRoute,
        run() {
          setSearching(true)
          ctx.ui.dialog
            .prompt({ title: "Search models", placeholder: "Provider or model name, empty to clear" })
            .then((q) => {
              setQuery(q ?? "")
              setSearching(false)
              setCursor(0)
            })
        },
      },
    ]

    const layerSpec = { mode: "global", priority: 10, commands: commandList }
    ctx.keymap.layer(() => layerSpec)

    return () => { }
  },
})