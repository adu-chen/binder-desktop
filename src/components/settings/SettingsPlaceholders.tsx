import { useMemo, useState, type ReactNode } from "react";
import {
  setThemePreference,
  useThemePreference,
  type ThemePreference,
} from "../../store/themeStore";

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

export function AccountSettingsView() {
  return (
    <div className="settings-stack">
      <SettingCard
        title="个人资料与登录态"
        description="管理 Binder 账号信息、头像与登录凭证。"
        badge="规划中"
      >
        <div className="settings-profile-banner">
          <div className="settings-avatar" aria-hidden="true">B</div>
          <div className="settings-profile-meta">
            <div className="settings-profile-name">
              <span>本地工作区用户</span>
              <span className="settings-pill is-muted">未绑定云端账号</span>
            </div>
            <span className="settings-row-hint">登录 Binder 账号后可同步预设模型、云端配额与多端偏好。</span>
          </div>
          <button type="button" className="settings-btn is-primary" disabled>
            登录 / 注册
          </button>
        </div>
        <SettingRow
          label="显示名称"
          hint="用于文档批注、审阅归属与团队协作展示"
          control={<input className="settings-input" value="Binder Author" disabled aria-label="显示名称" />}
        />
        <SettingRow
          label="绑定邮箱"
          hint="用于接收安全通知、账单凭证与多端登录验证"
          control={<button type="button" className="settings-btn" disabled>绑定邮箱</button>}
        />
      </SettingCard>

      <SettingCard
        title="多端设备与登录会话"
        description="查看当前账号在桌面端与浏览器中的活跃会话，支持远程下线。"
        badge="规划中"
      >
        <SettingRow
          label="当前设备 · macOS Desktop"
          hint="本地运行中 · 仅当前工作区可见"
          control={<span className="settings-pill is-forest">当前设备</span>}
        />
        <SettingRow
          label="退出其他所有设备"
          hint="撤销其他终端的登录令牌，不影响当前本地文件"
          control={<button type="button" className="settings-btn is-danger" disabled>全部下线</button>}
        />
      </SettingCard>

      <SettingCard
        title="团队与组织成员管理"
        description="面向团队版的成员邀请、角色权限（管理员 / 编辑者 / 只读）与审计策略。"
        badge="团队版预留"
      >
        <SettingRow
          label="组织空间"
          hint="暂未加入任何组织空间"
          control={<button type="button" className="settings-btn" disabled>创建或加入团队</button>}
        />
        <SettingRow
          label="成员角色与访问策略"
          hint="支持配置外部共享水印、模型白名单与导出权限"
          control={<button type="button" className="settings-btn" disabled>管理成员</button>}
        />
      </SettingCard>
    </div>
  );
}

export function BillingSettingsView() {
  return (
    <div className="settings-stack">
      <SettingCard
        title="当前订阅方案"
        description="订阅与配额由云端网关统一核验，客户端不存储敏感计费凭证。"
        badge="规划中"
      >
        <div className="settings-plan-box">
          <div>
            <div className="settings-plan-name">Binder Free</div>
            <div className="settings-row-hint">包含本地多格式编辑（DOCX / PPTX / XLSX / MD / HTML）与基础 AI 试用额度</div>
          </div>
          <button type="button" className="settings-btn is-primary" disabled>
            升级至 Pro
          </button>
        </div>
        <div className="settings-quota">
          <div className="settings-quota-hd">
            <span>本月预设模型调用额度</span>
            <span className="settings-mono">0 / 100 次（示例占位）</span>
          </div>
          <div className="settings-quota-bar" aria-hidden="true">
            <div className="settings-quota-fill" style={{ width: "8%" }} />
          </div>
          <span className="settings-row-hint">使用自定义 BYOK 密钥调用模型时，不消耗官方预设额度。</span>
        </div>
      </SettingCard>

      <SettingCard title="账单与兑换" badge="规划中">
        <SettingRow
          label="兑换码 / 团队授权码"
          hint="输入活动兑换码或企业离线授权码激活权益"
          control={<button type="button" className="settings-btn" disabled>输入兑换码</button>}
        />
        <SettingRow
          label="账单历史与发票"
          hint="查看订阅续费记录并下载电子发票"
          control={<button type="button" className="settings-btn" disabled>查看账单</button>}
        />
      </SettingCard>
    </div>
  );
}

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

export function WorkspaceSystemSettingsView() {
  return (
    <div className="settings-stack">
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
