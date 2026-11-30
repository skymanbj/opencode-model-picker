/**
 * 模型选择器 —— 按提供商折叠 + 滚动条
 *
 * 打开: /models 或 ctrl+m
 * 操作: ↑↓ 移动 · ←→/空格 折叠 · a 展开 · A 折叠 · / 搜索 · enter 选定 · esc 退出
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

    // 模型/提供商数据必须显式 sync，否则 list() 返回空数组
    const refresh = async () => {
      const loc = location()
      try {
        await Promise.all([
          ctx.data.location.model.sync(loc),
          ctx.data.location.provider.sync(loc),
        ])
        setReady(true)
      } catch (err) {
        setStatus(`✖ 加载模型失败：${err?.message ?? err}`)
      }
    }
    refresh()

    const providers = () => ctx.data.location.provider.list(location()) ?? []
    const models = () =>
      (ctx.data.location.model.list(location()) ?? []).filter((m) => m.status !== "deprecated")
    const providerName = (id) => providers().find((p) => p.id === id)?.name ?? id
    const current = () => ctx.ui.model.current()
    const isCurrent = (m) => current()?.providerID === m.providerID && current()?.modelID === m.id

    // 按提供商分组，扁平化成「标题行 + 模型行」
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

    // 写入全局 opencode.jsonc 的 model 字段。
    // json 与 jsonc 同时存在时 jsonc 后加载会覆盖 json，所以必须写 jsonc。
    // model 的结构是对象 { providerID, model }。
    async function apply(m) {
      const ref = `${m.providerID}/${m.id}`
      try {
        const home = process.env.USERPROFILE ?? process.env.HOME ?? ""
        const dir = `${home}/.config/opencode`
        const jsonc = `${dir}/opencode.jsonc`
        const json = `${dir}/opencode.json`
        let path = jsonc
        let raw = null
        try {
          raw = await Bun.file(jsonc).text()
        } catch {
          path = json
          raw = await Bun.file(json).text()
        }
        const cfg = JSON.parse(raw)
        cfg.model = { providerID: m.providerID, model: m.id }
        await Bun.write(path, JSON.stringify(cfg, null, 2) + "\n")

        // 后台服务缓存配置，不重启读不到新值
        let restarted = false
        try {
          const p = Bun.spawn(["opencode", "service", "restart"], {
            stdout: "ignore",
            stderr: "ignore",
          })
          await p.exited
          restarted = p.exitCode === 0
        } catch {}

        setStatus(
          restarted
            ? `✔ 已设为默认：${ref}（服务已重启，重开 opencode 生效）`
            : `✔ 已设为默认：${ref}（请手动重启 opencode）`,
        )
        ctx.ui.toast.show({ message: `默认模型 → ${ref}`, variant: "success" })
      } catch (err) {
        setStatus(`✖ ${err?.message ?? err}`)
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

    // ---- 路由页面 ----
    function Picker() {
      const theme = () => ctx.theme
      return (
        <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={1} paddingRight={1}>
          <box flexDirection="row" gap={1} flexShrink={0}>
            <text fg={theme().text.base} attributes={1}>
              模型选择器
            </text>
            <text fg={theme().text.muted}>
              {searching()
                ? `/ ${query() || "…"}`
                : `${models().length} 个模型 · ${rows().length} 行`}
            </text>
            <text fg={theme().text.muted}>
              ↑↓ 移动 · ←→/空格 折叠 · a 展开 · A 折叠 · / 搜索 · enter 选定 · esc 退出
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
                      backgroundColor={
                        cursor() === index()
                          ? theme().background.action.primary.focused
                          : undefined
                      }
                      onMouseUp={() => {
                        setCursor(index())
                        submit()
                      }}
                    >
                      <text
                        fg={
                          cursor() === index()
                            ? theme().text.action.primary.focused
                            : theme().text.base
                        }
                      >
                        {"  "}
                        {row.model?.name ?? row.model?.id}
                        {isCurrent(row.model) ? "  ●" : ""}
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
                      {row.collapsed ? "▸" : "▾"} {row.label} ({row.count})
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
              <text fg={theme().text.muted}>正在加载模型…</text>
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

    // 命令表保持稳定引用：每次返回新数组会让 keymap 视为新命令而重复注册
    const commandList = [
      {
        id: "opencode.model-picker.open",
        title: "模型选择器（按提供商折叠）",
        bind: "ctrl+m",
        palette: true,
        suggested: true,
        slash: { name: "models", aliases: ["mp"] },
        run() {
          setCursor(0)
          setQuery("")
          setSearching(false)
          setStatus("")
          rememberRoute()
          refresh()
          ctx.ui.router.navigate({ type: "plugin", name: ROUTE })
        },
      },
      {
        id: "opencode.model-picker.close",
        title: "关闭模型选择器",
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
            .prompt({ title: "搜索模型", placeholder: "提供商或模型名，留空清除" })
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

    return () => {}
  },
})
