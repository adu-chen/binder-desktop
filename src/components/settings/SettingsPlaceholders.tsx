import { useEffect, useMemo, useState, type ReactNode } from "react";
import { entTelemetryGetOptIn, entTelemetrySetOptIn } from "../../services/entService";
import { accountPortalUrl } from "../../services/acctPortal";
import { openExternalUrl } from "../../services/prvService";
import { acctStore, useAcctStore } from "../../store/acctStore";
import type { QuotaPair } from "../../services/entService";
import {
  setThemePreference,
  useThemePreference,
  type ThemePreference,
} from "../../store/themeStore";

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-028
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=SettingCardProps | out=SettingCardSurface | does_not=own_decision
 */
export function SettingCard({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description?: string;
  badge?: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-card">
      <div className="settings-card-hd">
        <div className="settings-card-titles">
          <h3 className="settings-card-title">{title}</h3>
          {description && <p className="settings-card-desc">{description}</p>}
        </div>
        {badge && <span className="settings-pill">{badge}</span>}
      </div>
      <div className="settings-card-body">{children}</div>
    </section>
  );
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-029
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=SettingRowProps | out=SettingRowSurface | does_not=own_decision
 */
export function SettingRow({
  label,
  hint,
  control,
}: {
  label: string;
  hint?: string;
  control: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">{label}</span>
        {hint && <span className="settings-row-hint">{hint}</span>}
      </div>
      <div className="settings-row-ctrl">{control}</div>
    </div>
  );
}

function PlaceholderSwitch({ checked = false }: { checked?: boolean }) {
  return (
    <span
      className={`settings-switch${checked ? " is-on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-disabled="true"
      title="规划中，待后端接线"
    >
      <span className="settings-switch-knob" />
    </span>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-015
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=AgentRulesSettingsProps | out=AgentRulesSettingsSurface | does_not=own_db_truth
 */
export function AgentRulesSettingsView() {
  return (
    <div className="settings-stack">
      <SettingCard
        title="交互与审阅行为"
        description="控制 Agent 生成改动时的呈现方式与确认边界。"
        badge="规划中"
      >
        <SettingRow
          label="行内辅助续写"
          hint="编辑停顿时自动预测下文，按 Tab 采纳"
          control={<PlaceholderSwitch checked />}
        />
        <SettingRow
          label="Diff 改动确认后落盘"
          hint="所有代理编辑默认以 Diff 卡片呈现，需人工确认后写入正文"
          control={<PlaceholderSwitch checked />}
        />
        <SettingRow
          label="高风险工具调用审批"
          hint="删除文件、批量跨文档改写前弹窗请求确认"
          control={
            <select className="settings-select" disabled defaultValue="ask" aria-label="高风险工具调用审批">
              <option value="ask">每次询问（推荐）</option>
              <option value="session">同会话免重复确认</option>
            </select>
          }
        />
      </SettingCard>

      <SettingCard
        title="全局写作偏好与指令（System Rules）"
        description="设定适用于全部文档的文风、术语约定与输出语言偏好。"
        badge="规划中"
      >
        <textarea
          className="settings-textarea"
          rows={4}
          disabled
          defaultValue="例如：中文正式文档保持克制、准确、避免空泛修辞；保留专有名词英文原名；表格数字统一保留两位小数。"
          aria-label="全局写作偏好指令"
        />
      </SettingCard>

      <SettingCard
        title="MCP 与外部能力扩展"
        description="接入知识库检索、外部数据源或自定义工具服务器。"
        badge="规划中"
      >
        <SettingRow
          label="已接入 MCP 服务"
          hint="当前尚未配置外部 MCP Server"
          control={<button type="button" className="settings-btn" disabled>添加服务</button>}
        />
      </SettingCard>
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-016
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=GeneralAppearanceProps | out=GeneralAppearanceSurface | does_not=own_db_truth
 */
export function GeneralAppearanceSettingsView() {
  const themePreference = useThemePreference();
  return (
    <div className="settings-stack">
      <SettingCard
        title="外观与主题"
        description="自定义 Binder 工作台的纸感主题、字号与语言。"
      >
        <SettingRow
          label="界面主题"
          hint="默认跟随系统；深色下文档纸张自动柔化，仍可在「视图 → 页面背景颜色」单独调整"
          control={
            <select
              className="settings-select"
              value={themePreference}
              onChange={(event) => setThemePreference(event.target.value as ThemePreference)}
              aria-label="界面主题"
            >
              <option value="system">跟随系统（默认）</option>
              <option value="light">浅色 · 暖纸</option>
              <option value="dark">深色 · 墨夜</option>
            </select>
          }
        />
        <SettingRow
          label="界面语言"
          hint="切换菜单、工具栏与提示文案语言"
          control={
            <select className="settings-select" disabled defaultValue="zh-CN" aria-label="界面语言">
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </select>
          }
        />
        <SettingRow
          label="界面字号缩放"
          hint="调整全局 UI 控件的基准显示比例"
          control={
            <select className="settings-select" disabled defaultValue="100" aria-label="界面字号缩放">
              <option value="90">90% 紧凑</option>
              <option value="100">100% 标准</option>
              <option value="110">110% 舒适</option>
            </select>
          }
        />
      </SettingCard>

      <SettingCard title="启动与窗口行为" badge="规划中">
        <SettingRow
          label="启动时恢复上次工作区"
          hint="自动重新打开上次关闭前的项目目录与文档标签"
          control={<PlaceholderSwitch checked />}
        />
        <SettingRow
          label="关闭最后标签时保持空工作台"
          hint="不退出应用，保留文件树与 Agent 面板"
          control={<PlaceholderSwitch checked />}
        />
      </SettingCard>
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-017
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=EditorPrefsProps | out=EditorPrefsSurface | does_not=own_db_truth
 */
export function EditorPrefsSettingsView() {
  return (
    <div className="settings-stack">
      <SettingCard
        title="保存与版本保护"
        description="控制文档脏态保存时机与未保存改动审阅行为。"
        badge="规划中"
      >
        <SettingRow
          label="自动保存"
          hint="开启后在停止输入指定间隔后自动写回本地文件"
          control={<PlaceholderSwitch checked={false} />}
        />
        <SettingRow
          label="保存后自动清零未保存改动高亮"
          hint="审阅工具栏「未保存改动」在保存成功后自动重置基线"
          control={<PlaceholderSwitch checked />}
        />
      </SettingCard>

      <SettingCard
        title="多格式默认视图（DOCX / PPTX / XLSX）"
        description="分别设置三类编辑宿主的初始辅助线与视图组件。"
        badge="规划中"
      >
        <SettingRow
          label="DOCX 默认显示水平标尺"
          hint="新建或打开文字文档时显示页边距标尺"
          control={<PlaceholderSwitch checked />}
        />
        <SettingRow
          label="PPTX 画布智能对齐参考线"
          hint="拖拽文本框或图形时自动吸附中心线与边距"
          control={<PlaceholderSwitch checked />}
        />
        <SettingRow
          label="XLSX 默认显示网格线与公式栏"
          hint="打开电子表格时默认展示单元格网格线与顶部编辑栏"
          control={<PlaceholderSwitch checked />}
        />
      </SettingCard>
    </div>
  );
}

const SHORTCUT_GROUPS: Array<{
  group: string;
  items: Array<{ action: string; keys: string[] }>;
}> = [
  {
    group: "全局与窗口",
    items: [
      { action: "保存当前文档", keys: ["⌘", "S"] },
      { action: "打开设置中心", keys: ["⌘", ","] },
      { action: "关闭当前标签", keys: ["⌘", "W"] },
    ],
  },
  {
    group: "编辑与撤销",
    items: [
      { action: "撤销上一步（含单条改动还原）", keys: ["⌘", "Z"] },
      { action: "重做", keys: ["⇧", "⌘", "Z"] },
      { action: "文内查找 / 替换", keys: ["⌘", "F"] },
      { action: "画布缩放（滚轮 / 捏合）", keys: ["⌘", "滚轮"] },
    ],
  },
  {
    group: "Agent 协同",
    items: [
      { action: "发送消息", keys: ["Enter"] },
      { action: "输入框换行", keys: ["⇧", "Enter"] },
      { action: "引用当前文档或选区", keys: ["@"] },
    ],
  },
];

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-018
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=ShortcutsSettingsProps | out=ShortcutsSettingsSurface | does_not=own_db_truth
 */
export function ShortcutsSettingsView() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!q) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (it) =>
          it.action.toLowerCase().includes(q)
          || it.keys.join(" ").toLowerCase().includes(q),
      ),
    })).filter((g) => g.items.length > 0);
  }, [q]);

  return (
    <div className="settings-stack">
      <div className="settings-inline-search">
        <input
          type="text"
          className="settings-input"
          style={{ width: "100%" }}
          placeholder="搜索快捷键或操作名称…"
          aria-label="搜索快捷键"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {filtered.length === 0 ? (
        <div className="settings-empty">未匹配到包含「{query}」的快捷键</div>
      ) : (
        filtered.map((g) => (
          <SettingCard key={g.group} title={g.group} badge="自定义改键规划中">
            {g.items.map((it) => (
              <SettingRow
                key={it.action}
                label={it.action}
                control={
                  <span className="settings-kbd-group">
                    {it.keys.map((k) => (
                      <kbd key={k} className="settings-kbd">{k}</kbd>
                    ))}
                  </span>
                }
              />
            ))}
          </SettingCard>
        ))
      )}
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-019
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=WorkspaceSystemSettingsProps | out=WorkspaceSystemSettingsSurface | does_not=own_db_truth
 */
export function WorkspaceSystemSettingsView() {
  const [telemetryOptIn, setTelemetryOptIn] = useState(false);
  const [telemetrySaving, setTelemetrySaving] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    void entTelemetryGetOptIn()
      .then((enabled) => setTelemetryOptIn(Boolean(enabled)))
      .catch(() => setTelemetryOptIn(false));
  }, []);

  const toggleTelemetry = async (next: boolean) => {
    setTelemetrySaving(true);
    try {
      if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        const persisted = await entTelemetrySetOptIn(next);
        setTelemetryOptIn(Boolean(persisted));
      } else {
        setTelemetryOptIn(next);
      }
    } catch {
      /* 遥测偏好保存失败不阻断设置页 */
    } finally {
      setTelemetrySaving(false);
    }
  };

  return (
    <div className="settings-stack">
      <SettingCard
        title="诊断与隐私遥测"
        description="严格遵循默认关闭（Strict Opt-in）：未手动开启前零网络上报；开启后仅上报脱敏计数、耗时与错误码，严禁包含任何文档正文、Prompt、密钥或宿主机路径。"
        badge={telemetryOptIn ? "已开启" : "默认关闭"}
      >
        <SettingRow
          label="匿名诊断遥测（Strict Opt-in）"
          hint="帮助持续改进 Agent 稳定性、缓存命中率与格式兼容性；断网静默降级，随时可关闭。"
          control={
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                aria-label="匿名诊断遥测（Strict Opt-in）"
                checked={telemetryOptIn}
                disabled={telemetrySaving}
                onChange={(e) => void toggleTelemetry(e.target.checked)}
              />
              <span>{telemetryOptIn ? "开启" : "关闭"}</span>
            </label>
          }
        />
      </SettingCard>

      <SettingCard
        title="工作区与本地数据"
        description="Binder 坚持本地文件优先，所有文档与历史均存储在你的工作区目录内。"
        badge="规划中"
      >
        <SettingRow
          label="默认工作区目录"
          hint="新建项目或启动无记忆时默认打开的路径"
          control={<button type="button" className="settings-btn" disabled>选择目录</button>}
        />
        <SettingRow
          label="清理本地预览缓存"
          hint="清理缩略图与临时渲染缓存，不影响任何源文档"
          control={<button type="button" className="settings-btn" disabled>清理缓存</button>}
        />
        <SettingRow
          label="导出诊断日志"
          hint="打包脱敏运行日志，便于排查排版或网关连接问题"
          control={<button type="button" className="settings-btn" disabled>导出日志</button>}
        />
      </SettingCard>

      <SettingCard title="关于 Binder">
        <SettingRow
          label="当前版本"
          hint="Binder Desktop · AI 原生多格式文档写作工作台"
          control={<span className="settings-mono">v0.2.0-dev</span>}
        />
        <SettingRow
          label="软件更新"
          hint="自动检查稳定版更新包"
          control={<button type="button" className="settings-btn" disabled>检查更新</button>}
        />
      </SettingCard>
    </div>
  );
}

function quotaText(quota: QuotaPair): string {
  return `${quota.used} / ${quota.limit} 次`;
}

function quotaPercent(quota: QuotaPair): number {
  if (!Number.isFinite(quota.limit) || quota.limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((quota.used / quota.limit) * 100)));
}

function statusLabel(status: string): string {
  if (status === "active") return "有效";
  if (status === "none") return "未订阅";
  if (status === "suspended") return "已暂停";
  return status;
}

/** 「订阅与配额」只读快照（S2 · BR-ENT-DATA-002 / X-FORBID-002）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-020
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=BillingSettingsProps | out=BillingSettingsSurface | does_not=own_db_truth
 */
export function BillingSettingsView({ onNavigateToAccount }: { onNavigateToAccount?: () => void }) {
  const { status, subscription, subscriptionLoading, subscriptionError, authLoading, reauthRequired } =
    useAcctStore();
  const authenticated = status?.authenticated === true;

  useEffect(() => {
    void (async () => {
      const current = await acctStore.refreshAuthStatus();
      if (current?.authenticated) await acctStore.refreshSubscription();
    })();
  }, []);

  return (
    <div className="settings-stack">
      <SettingCard
        title="当前订阅方案"
        description="订阅与配额由云端网关统一核验，本页只读展示，不缓存、不参与本地门禁。"
        badge={subscription ? statusLabel(subscription.subscription_status) : undefined}
      >
        {!authenticated ? (
          <div className="settings-auth-gate">
            <p className="settings-row-hint">
              {reauthRequired ? "登录已过期，请先重新认证后查看订阅。" : "登录后可查看当前套餐与真实用量。"}
            </p>
            {onNavigateToAccount && (
              <button type="button" className="settings-btn is-primary" onClick={onNavigateToAccount}>
                前往账户登录
              </button>
            )}
          </div>
        ) : subscriptionLoading || authLoading ? (
          <p className="settings-row-hint">读取订阅快照…</p>
        ) : subscriptionError ? (
          <p className="settings-auth-error" role="alert">{subscriptionError}</p>
        ) : !subscription ? (
          <p className="settings-row-hint">暂无订阅快照，请刷新后重试。</p>
        ) : (
          <>
            <div className="settings-plan-box">
              <div>
                <div className="settings-plan-name">
                  Binder {subscription.plan.toUpperCase()}
                  <span className="settings-pill is-muted">{statusLabel(subscription.subscription_status)}</span>
                </div>
                <div className="settings-row-hint">
                  套餐与用量由服务端唯一提供；BYOK：{subscription.byok_allowed ? "可用" : "不可用"}
                </div>
              </div>
              <button
                type="button"
                className="settings-btn is-primary"
                onClick={() => void openExternalUrl(accountPortalUrl("billing"))}
              >
                升级 / 管理订阅
              </button>
            </div>
            <div className="settings-quota">
              <div className="settings-quota-hd">
                <span>当日调用</span>
                <span className="settings-mono">{quotaText(subscription.daily)}</span>
              </div>
              <div
                className="settings-quota-bar"
                role="progressbar"
                aria-label="当日额度使用"
                aria-valuemin={0}
                aria-valuemax={subscription.daily.limit}
                aria-valuenow={subscription.daily.used}
              >
                <div className="settings-quota-fill" style={{ width: `${quotaPercent(subscription.daily)}%` }} />
              </div>
            </div>
            <div className="settings-quota">
              <div className="settings-quota-hd">
                <span>本月调用</span>
                <span className="settings-mono">{quotaText(subscription.monthly)}</span>
              </div>
              <div
                className="settings-quota-bar"
                role="progressbar"
                aria-label="本月额度使用"
                aria-valuemin={0}
                aria-valuemax={subscription.monthly.limit}
                aria-valuenow={subscription.monthly.used}
              >
                <div className="settings-quota-fill" style={{ width: `${quotaPercent(subscription.monthly)}%` }} />
              </div>
            </div>
            <span className="settings-row-hint">
              快照生成于 {subscription.generated_at}；购买、账单与发票在官网门户完成，桌面端不内嵌支付。
            </span>
          </>
        )}
      </SettingCard>

      <SettingCard title="账单与兑换" badge="后续版本">
        <span className="settings-row-hint">
          兑换码、账单历史与发票将在账户门户统一提供；本版本不提供占位入口。
        </span>
      </SettingCard>
    </div>
  );
}
