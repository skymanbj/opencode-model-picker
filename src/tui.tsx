/**
 * YG 模型选择器 —— 按提供商折叠 + 滚动条
 *
 * 打开: /models  或  ctrl+m
 * 操作:
 *   ↑/↓        移动光标
 *   ←/→  或  space  折叠/展开当前提供商
 *   a          全部展开
 *   A          全部折叠
 *   enter      选定模型 → 写入配置并切换
 *   /          进入搜索（输入提供商或模型名过滤）
 *   esc        关闭
 *
 * 分组标题行显示提供商名与模型数量；折叠后该组只留标题行，
 * 长列表因此可以一屏看完，右侧 scrollbox 常驻滚动条指示剩余量。
 */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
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

    const location = () => ctx.location ?? ctx.data.location.default()
    const providers = () => ctx.data.location.provider.list(location()) ?? []
    const models = () =>
      (ctx.data.location.model.list(location()) ?? []).filter((m) => m.status !== "deprecated")

    const providerName = (id) => providers().find((p) => p.id === id)?.name ?? id

    // 按提供商分组，生成扁平化的行列表（标题行 + 模型行）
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
                m.id.toLowerCase().includes(q) ||
                (m.name ?? "").toLowerCase().includes(q) ||
                pid.toLowerCase().includes(q),
            )
          : list
        if (q) {
          for (const m of matched) out.push({ kind: "model", model: m, provider: pid })
          continue
        }
        const isCollapsed = collapsed().has(pid)
        out.push({ kind: "header", provider: pid, label: providerName(pid), count: matched.length, collapsed: isCollapsed })
        if (!isCollapsed) for (const m of matched) out.push({ kind: "model", model: m, provider: pid })
      }
      return out
    })

    const current = () => ctx.ui.model.current()

    const isCurrent = (m) =>
      current()?.providerID === m.providerID && current()?.modelID === m.id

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

    // 写入全局配置的 model 字段。
    // 关键事实（用 `opencode debug config` 验证过）：
    //   1. ~/.config/opencode/ 下同时存在 opencode.json 和 opencode.jsonc
    //   2. 加载顺序 json -> jsonc，**jsonc 后加载会覆盖 json**
    //   3. 所以必须写 opencode.jsonc，否则改动被覆盖
    async function apply(m) {
      const ref = `${m.providerID}/${m.id}`
      try {
        const home = process.env.USERPROFILE ?? process.env.HOME ?? ""
        const dir = `${home}/.config/opencode`
        const jsonc = `${dir}/opencode.jsonc`
        const json = `${dir}/opencode.json`

        // 优先写后加载的 jsonc（不存在则回退 json）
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

        // 后台服务会缓存配置，不重启就读不到新值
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
        <box
          flexDirection="column"
          flexGrow={1}
          minHeight={0}
          paddingLeft={1}
          paddingRight={1}
          gap={0}
        >
          <box flexDirection="row" gap={1} flexShrink={0}>
            <text fg={theme().text.base} attributes={1}>
              模型选择器
            </text>
            <text fg={theme().text.muted}>
              {searching() ? `/ ${query() || "…"}` : `${rows().length} 行`}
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
                      backgroundColor={cursor() === index() ? theme().background.action.primary.focused : undefined}
                      onMouseUp={() => {
                        setCursor(index())
                        submit()
                      }}
                    >
                      <text fg={cursor() === index() ? theme().text.action.primary.focused : theme().text.base}>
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
        </box>
      )
    }

    // ---- 注册路由 ----
    ctx.ui.router.register({
      name: ROUTE,
      render: () => <Picker />,
    })

    // 当前是否停留在本插件路由上（导航键只在此时生效，避免抢占全局按键）
    const onRoute = () => {
      const r = ctx.ui.router.current()
      return r?.type === "plugin" && r.name === ROUTE
    }

    // 记住打开前的路由，Esc 时回到原处
    let returnRoute = { type: "home" }
    const rememberRoute = () => {
      const r = ctx.ui.router.current()
      if (!r || r.type === "plugin") return
      returnRoute =
        r.type === "session" ? { type: "session", sessionID: r.sessionID } : { type: "home" }
    }
    const closePicker = () => {
      ctx.ui.router.navigate(returnRoute)
    }

    // ---- 命令 + 按键 ----
    ctx.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "opencode.model-picker.open",
          title: "模型选择器（按提供商折叠）",
          bind: "ctrl+m",
          palette: true,
          // 放进命令面板顶部的 Suggested 组，与「Switch model」并列
          suggested: true,
          slash: { name: "models", aliases: ["mp"] },
          run() {
            setCursor(0)
            setQuery("")
            setSearching(false)
            setStatus("")
            rememberRoute()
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
      ],
    }))

    return () => {}
  },
})

