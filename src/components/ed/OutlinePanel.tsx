import { useEffect, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { useOutline } from "../../store/outlineStore";
import { useEdStore } from "../../store/edStore";
import { getActiveEditor } from "../../services/edLocate";
import { paginationKey } from "./extensions/Pagination";

export interface PageThumbnailItem {
  pageNumber: number;
  pos: number;
  snippet: string;
}

/**
 * 大纲面板（PI-ED-12 · N1 · 视图层）+ Wave 4b 页面缩略图导航。
 * 默认展示活动文档标题树（outlineStore 投影），点击经 blockId 精确跳转；
 * 分页 BDocx 文档额外提供「页面」子视图，按 paginationKey 断点提取每页首块摘要，
 * 点击微缩纸张卡片直达对应页首。
 */

/** 按 blockId 跳转到块（光标置块首 + 滚入视区）；块不存在（已删除）静默不动（大纲随即会刷新）。 */
function jumpToBlock(blockId: string): void {
  const ed = getActiveEditor();
  if (!ed) return;
  let pos = -1;
  let p = 0;
  ed.state.doc.forEach((node) => {
    if (pos === -1 && node.attrs.blockId === blockId) pos = p;
    p += node.nodeSize;
  });
  if (pos === -1) return;
  ed.chain().focus().setTextSelection(pos + 1).scrollIntoView().run();
}

/** 从活动编辑器的分页计划中提取每页页码、起始文档位置与首段摘要（导出供单测）。 */
export function extractPageThumbnails(editor: Editor | null): PageThumbnailItem[] {
  if (!editor?.state?.doc) return [];
  const doc = editor.state.doc;
  const maxPos = Math.max(1, doc.content.size);
  const ps = paginationKey.getState(editor.state);
  const breaks = ps?.enabled ? (ps.plan?.breaks ?? []) : [];
  const starts: number[] = [1];
  for (const br of breaks) {
    const pos = Math.max(1, Math.min(maxPos, br.pos));
    starts.push(pos);
  }
  return starts.map((startPos, index) => {
    const nextStart = starts[index + 1] ?? doc.content.size;
    const raw = doc.textBetween(
      Math.min(startPos, doc.content.size),
      Math.min(Math.max(startPos, nextStart), doc.content.size),
      " ",
    ).replace(/\s+/g, " ").trim();
    return {
      pageNumber: index + 1,
      pos: startPos,
      snippet: raw ? raw.slice(0, 48) : "（空白页）",
    };
  });
}

function jumpToPagePos(pos: number, pageNumber: number): void {
  const ed = getActiveEditor();
  if (!ed) return;
  const clamped = Math.max(1, Math.min(pos, Math.max(1, ed.state.doc.content.size)));
  const root = ed.view?.dom;
  if (root) {
    const target = pageNumber <= 1
      ? root
      : root.querySelectorAll<HTMLElement>(".rm-page-gap")[pageNumber - 2];
    target?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  try {
    ed.chain().focus().setTextSelection(clamped).run();
  } catch {
    // 跨页边界若落在原子块起点，已由 scrollIntoView 完成页面定位
  }
}

export function OutlinePanel({ headerTabs }: { headerTabs?: ReactNode } = {}) {
  const items = useOutline();
  const { openPath, editFormat } = useEdStore();
  const [subView, setSubView] = useState<"outline" | "pages">("outline");
  const [pages, setPages] = useState<PageThumbnailItem[]>([]);

  const supportsPages = Boolean(openPath) && editFormat === "html";

  useEffect(() => {
    if (!supportsPages && subView === "pages") setSubView("outline");
  }, [supportsPages, subView]);

  useEffect(() => {
    if (!supportsPages || subView !== "pages") return;
    const ed = getActiveEditor();
    const refresh = () => setPages(extractPageThumbnails(getActiveEditor()));
    refresh();
    if (!ed) return;
    ed.on("transaction", refresh);
    return () => {
      ed.off("transaction", refresh);
    };
  }, [supportsPages, subView, openPath]);

  const emptyText = !openPath
    ? "打开文档后显示大纲"
    : items.length === 0
      ? "当前文档没有标题"
      : null;

  return (
    <>
      {/* 与文件树共用侧栏头部结构：工作区/大纲页签由 Workbench 注入，独立使用时回落为静态标题。 */}
      <div className="ftn-top outline-top">
        <div className="filetree-hd">
          {headerTabs ?? <span className="label">大纲</span>}
          <span className="filetree-hd-actions">
            {supportsPages && (
              <span className="outline-subtabs" role="tablist" aria-label="导航视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={subView === "outline"}
                  className={`outline-subtab${subView === "outline" ? " active" : ""}`}
                  onClick={() => setSubView("outline")}
                >
                  大纲
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subView === "pages"}
                  className={`outline-subtab${subView === "pages" ? " active" : ""}`}
                  onClick={() => setSubView("pages")}
                >
                  页面
                </button>
              </span>
            )}
          </span>
        </div>
      </div>
      {subView === "pages" && supportsPages ? (
        pages.length === 0 ? (
          <p className="muted outline-empty">正在分页…</p>
        ) : (
          <nav className="outline-pages" aria-label="页面缩略图">
            {pages.map((page) => (
              <button
                key={page.pageNumber}
                type="button"
                className="outline-page-card"
                title={`跳转到第 ${page.pageNumber} 页`}
                onClick={() => jumpToPagePos(page.pos, page.pageNumber)}
              >
                <span className="outline-page-sheet">
                  <span className="outline-page-snippet">{page.snippet}</span>
                </span>
                <span className="outline-page-num">第 {page.pageNumber} 页</span>
              </button>
            ))}
          </nav>
        )
      ) : emptyText ? (
        <p className="muted outline-empty">{emptyText}</p>
      ) : (
        <nav className="outline" aria-label="文档大纲">
          {items.map((it) => (
            <button
              key={it.blockId}
              className={`outline-item outline-l${Math.min(it.level, 4)}`}
              title={it.text}
              onClick={() => jumpToBlock(it.blockId)}
            >
              {it.text || "（无标题文本）"}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}
