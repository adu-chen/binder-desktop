import { buildFrozenPrintHtml } from "./inspectorRuntime";
import type { HtmlCanvasWidthPreset, HtmlParseMap } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-169
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=OfficePresetIdOrHtmlSourceAndParseMap | out=ZeroExternalCdnThemeTokensMicroComponentsSkeletonsAndSlideSlices | does_not=enforce_rigid_schema_or_load_remote_cdn
 */

export type HtmlThemePresetId = "editorial" | "executive" | "studio";

export interface HtmlThemePreset {
  id: HtmlThemePresetId;
  label: string;
  tokens: Record<string, string>;
}

export const HTML_THEME_PRESETS: readonly HtmlThemePreset[] = [
  {
    id: "editorial",
    label: "暖纸人文",
    tokens: {
      "--bg": "#faf8f4",
      "--surface": "#ffffff",
      "--ink": "#1f2937",
      "--muted": "#64748b",
      "--accent": "#b45309",
      "--border": "#e5dfd3",
    },
  },
  {
    id: "executive",
    label: "商务汇报",
    tokens: {
      "--bg": "#f8fafc",
      "--surface": "#ffffff",
      "--ink": "#0f172a",
      "--muted": "#475569",
      "--accent": "#2563eb",
      "--border": "#e2e8f0",
    },
  },
  {
    id: "studio",
    label: "深色演播",
    tokens: {
      "--bg": "#0f172a",
      "--surface": "#1e293b",
      "--ink": "#f8fafc",
      "--muted": "#94a3b8",
      "--accent": "#14b8a6",
      "--border": "#334155",
    },
  },
];

export type HtmlMicroComponentId = "kpi_strip" | "calc_table" | "callout_summary" | "slide_section";

export interface HtmlMicroComponentPreset {
  id: HtmlMicroComponentId;
  label: string;
  description: string;
  html: string;
}

export const HTML_MICRO_COMPONENTS: readonly HtmlMicroComponentPreset[] = [
  {
    id: "kpi_strip",
    label: "KPI 指标卡",
    description: "三列核心指标展示区（支持打印定格与数据绑定）",
    html: `<section data-binder-component="kpi-strip" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:16px 0;">
  <div style="padding:14px;border:1px solid var(--border,#e2e8f0);border-radius:8px;background:var(--surface,#fff);">
    <div style="font-size:12px;color:var(--muted,#64748b);">核心营收</div>
    <div data-binder-bind="revenue" style="font-size:24px;font-weight:700;color:var(--accent,#2563eb);margin-top:4px;">¥185.0M</div>
    <div style="font-size:12px;color:#0f766e;margin-top:2px;">同比 +18.4%</div>
  </div>
  <div style="padding:14px;border:1px solid var(--border,#e2e8f0);border-radius:8px;background:var(--surface,#fff);">
    <div style="font-size:12px;color:var(--muted,#64748b);">毛利率</div>
    <div data-binder-bind="margin" style="font-size:24px;font-weight:700;color:var(--ink,#0f172a);margin-top:4px;">62.5%</div>
    <div style="font-size:12px;color:var(--muted,#64748b);margin-top:2px;">目标达成 104%</div>
  </div>
  <div style="padding:14px;border:1px solid var(--border,#e2e8f0);border-radius:8px;background:var(--surface,#fff);">
    <div style="font-size:12px;color:var(--muted,#64748b);">活跃客户数</div>
    <div data-binder-bind="customers" style="font-size:24px;font-weight:700;color:var(--ink,#0f172a);margin-top:4px;">1,420</div>
    <div style="font-size:12px;color:#0f766e;margin-top:2px;">净留存 116%</div>
  </div>
</section>`,
  },
  {
    id: "calc_table",
    label: "测算对比表",
    description: "含表头与合计行的清晰办公测算表",
    html: `<section data-binder-component="calc-table" style="margin:16px 0;">
  <table style="width:100%;border-collapse:collapse;font-size:13px;background:var(--surface,#fff);">
    <thead>
      <tr style="border-bottom:2px solid var(--ink,#1e293b);text-align:left;">
        <th style="padding:8px 10px;">业务条线</th>
        <th style="padding:8px 10px;text-align:right;">本季实际</th>
        <th style="padding:8px 10px;text-align:right;">季度预算</th>
        <th style="padding:8px 10px;text-align:right;">达成率</th>
      </tr>
    </thead>
    <tbody>
      <tr style="border-bottom:1px solid var(--border,#e2e8f0);">
        <td style="padding:8px 10px;">企业订阅</td>
        <td style="padding:8px 10px;text-align:right;">112.0</td>
        <td style="padding:8px 10px;text-align:right;">105.0</td>
        <td style="padding:8px 10px;text-align:right;color:#0f766e;">106.7%</td>
      </tr>
      <tr style="border-bottom:1px solid var(--border,#e2e8f0);">
        <td style="padding:8px 10px;">专业服务</td>
        <td style="padding:8px 10px;text-align:right;">73.0</td>
        <td style="padding:8px 10px;text-align:right;">72.0</td>
        <td style="padding:8px 10px;text-align:right;color:#0f766e;">101.4%</td>
      </tr>
    </tbody>
    <tfoot>
      <tr style="border-top:2px solid var(--ink,#1e293b);font-weight:700;">
        <td style="padding:8px 10px;">合计（百万元）</td>
        <td style="padding:8px 10px;text-align:right;">185.0</td>
        <td style="padding:8px 10px;text-align:right;">177.0</td>
        <td style="padding:8px 10px;text-align:right;">104.5%</td>
      </tr>
    </tfoot>
  </table>
</section>`,
  },
  {
    id: "callout_summary",
    label: "执行摘要框",
    description: "高亮核心结论与下一步行动建议",
    html: `<aside data-binder-component="callout-summary" style="margin:16px 0;padding:14px 16px;border-left:4px solid var(--accent,#2563eb);background:var(--surface,#f8fafc);border-radius:0 8px 8px 0;">
  <strong style="display:block;margin-bottom:6px;color:var(--ink,#0f172a);">执行摘要</strong>
  <p style="margin:0;color:var(--muted,#475569);line-height:1.65;">本阶段核心目标已按期达成，建议下一周期聚焦重点客户扩展与交付效率优化。</p>
</aside>`,
  },
  {
    id: "slide_section",
    label: "演播章节页",
    description: "自动被演播模式识别为独立翻页切片",
    html: `<section data-binder-slide="1" style="margin:24px 0;padding:28px;border:1px solid var(--border,#e2e8f0);border-radius:12px;background:var(--surface,#fff);">
  <h2 style="margin:0 0 10px;color:var(--ink,#0f172a);">新增演播章节</h2>
  <p style="margin:0;color:var(--muted,#475569);line-height:1.7;">在此补充本页核心论点、图表或数据结论；演播模式下可单独全屏展示，打印时自动按定宽排版。</p>
</section>`,
  },
];

export type HtmlSkeletonKind = "report" | "dashboard" | "deck";

/**
 * 生成 100% 离线自包含、零外部 CDN 的可选单文件 HTML 骨架（不强制锁定用户结构）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-425
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlDocumentInput | out=HtmlDocumentSkeleton | does_not=own_decision
 */
export function buildHtmlDocumentSkeleton(
  kind: HtmlSkeletonKind,
  title = "Binder 聚合文档",
  themeId: HtmlThemePresetId = "executive",
): string {
  const theme = HTML_THEME_PRESETS.find((t) => t.id === themeId) ?? HTML_THEME_PRESETS[1]!;
  const cssVars = Object.entries(theme.tokens)
    .map(([k, v]) => `      ${k}: ${v};`)
    .join("\n");
  const safeTitle = title.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const kpi = HTML_MICRO_COMPONENTS[0]!.html;
  const table = HTML_MICRO_COMPONENTS[1]!.html;
  const callout = HTML_MICRO_COMPONENTS[2]!.html;

  const body =
    kind === "dashboard"
      ? `  <header style="margin-bottom:20px;">
    <h1 style="margin:0 0 6px;">${safeTitle}</h1>
    <p style="margin:0;color:var(--muted);">单文件数据测算驾驶舱 · 修改 JSON 数据岛实时重算</p>
  </header>
  ${kpi}
  ${table}
  <script id="metrics" type="application/json">
{
  "revenue": "¥185.0M",
  "margin": "62.5%",
  "customers": "1,420"
}
  </script>
  <script>
    function renderMetrics(data) {
      if (!data) return;
      document.querySelectorAll("[data-binder-bind]").forEach(function (el) {
        var key = el.getAttribute("data-binder-bind");
        if (key && Object.prototype.hasOwnProperty.call(data, key)) el.textContent = String(data[key]);
      });
    }
    try { renderMetrics(JSON.parse(document.getElementById("metrics").textContent || "{}")); } catch (_) {}
    window.addEventListener("binder:data-updated", function (e) { if (e.detail && e.detail.data) renderMetrics(e.detail.data); });
  </script>`
      : kind === "deck"
        ? `  <section data-binder-slide="1" style="padding:36px 28px;border:1px solid var(--border);border-radius:12px;background:var(--surface);margin-bottom:20px;">
    <h1 style="margin:0 0 10px;">${safeTitle}</h1>
    <p style="margin:0;color:var(--muted);">章节演播简报 · 支持纵向阅读、定格打印与一键演播翻页</p>
  </section>
  <section data-binder-slide="1" style="padding:28px;border:1px solid var(--border);border-radius:12px;background:var(--surface);margin-bottom:20px;">
    <h2 style="margin:0 0 12px;">核心经营指标</h2>
    ${kpi}
  </section>
  <section data-binder-slide="1" style="padding:28px;border:1px solid var(--border);border-radius:12px;background:var(--surface);">
    <h2 style="margin:0 0 12px;">行动结论</h2>
    ${callout}
  </section>`
        : `  <header style="margin-bottom:20px;border-bottom:1px solid var(--border);padding-bottom:14px;">
    <h1 style="margin:0 0 6px;">${safeTitle}</h1>
    <p style="margin:0;color:var(--muted);">定宽单文件分析报告 · 离线双击与打印一致</p>
  </header>
  ${callout}
  ${kpi}
  ${table}`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    :root {
${cssVars}
      --binder-canvas-max-width: 840px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      padding: 28px 24px 48px;
      max-width: var(--binder-canvas-max-width);
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
      line-height: 1.6;
    }
    @media print {
      body { padding: 0; background: #fff; }
    }
  </style>
</head>
<body>
${body}
</body>
</html>
`;
}

export interface HtmlSlideSlice {
  index: number;
  sid: number;
  title: string;
  safeHtml: string;
}

/**
 * 提取演播模式章节切片（先放后收：优先匹配 `data-binder-slide` / `.slide`，
 * 否则自动降级按顶层 `<section>` / `<article>` 分页；每页均经 `buildFrozenPrintHtml` 净化为无脚本安全隔离快照）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-426
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlDocument | out=HtmlSlideSectionList | does_not=own_decision
 */
export function extractHtmlSlideSections(
  source: string,
  parseMap: HtmlParseMap,
  canvasWidth: HtmlCanvasWidthPreset = 1280,
): HtmlSlideSlice[] {
  const headStyles = (source.match(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi) ?? []).join("\n");

  const explicitSlides = parseMap.elements.filter((el) => {
    const startRaw = source.slice(el.startTag[0], el.startTag[1]);
    return (
      /\bdata-binder-slide\b/i.test(startRaw) ||
      el.className.split(/\s+/).includes("slide")
    );
  });

  const bodyEl = parseMap.elements.find((el) => el.tag === "body") ?? null;
  const fallbackSections =
    explicitSlides.length > 0
      ? explicitSlides
      : parseMap.elements.filter(
          (el) =>
            (el.tag === "section" || el.tag === "article") &&
            (bodyEl ? el.parentSid === bodyEl.sid : el.depth <= 2),
        );

  const chosen = fallbackSections.length > 0 ? fallbackSections : bodyEl ? [bodyEl] : [];
  if (chosen.length === 0) {
    return [
      {
        index: 0,
        sid: 0,
        title: "第 1 页",
        safeHtml: buildFrozenPrintHtml(source, { canvasWidth }),
      },
    ];
  }

  return chosen.map((el, idx) => {
    const outer = source.slice(el.range[0], el.range[1]);
    const headingMatch = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/i.exec(outer);
    const title = headingMatch
      ? headingMatch[1]!.replace(/<[^>]+>/g, "").trim() || `第 ${idx + 1} 页`
      : `第 ${idx + 1} 页`;
    const wrapped = `<!doctype html><html><head><meta charset="utf-8">${headStyles}<style>body{margin:0 auto;padding:24px;}</style></head><body>${outer}</body></html>`;
    return {
      index: idx,
      sid: el.sid,
      title,
      safeHtml: buildFrozenPrintHtml(wrapped, { canvasWidth, title }),
    };
  });
}
