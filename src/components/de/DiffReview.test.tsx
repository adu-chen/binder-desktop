/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { deStore, type DiffView } from "../../store/deStore";
import type { DocumentImageSnapshot } from "../../services/edImageOps";
import { DiffAllActionsBar } from "./DiffAllActionsBar";
import { DiffCard } from "./DiffCard";
import { DiffList } from "./DiffList";

// Migrated intact from src/components/de/DiffAllActionsBar.test.tsx.
{
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const diff = (id: string, state: DiffView["state"]): DiffView => ({
  diffId: id,
  blockId: "",
  title: id,
  before: "before",
  after: "after",
  state,
});

beforeEach(() => {
  deStore.reset();
});

afterEach(() => {
  cleanup();
  deStore.reset();
});

describe("DiffAllActionsBar", () => {
  // covers: BR-DE-STATE-001
  it("有待裁决修改时显示批量操作按钮", () => {
    deStore.addDiff(diff("d1", "pending"));

    render(<DiffAllActionsBar />);

    expect(screen.getByText("1 条待裁决")).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部接受" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部拒绝" })).toBeTruthy();
  });

  // covers: BR-DE-STATE-001
  it("批量应用中显示进度栏", () => {
    deStore.setBatch("applying");

    render(<DiffAllActionsBar />);

    expect(screen.getByText(/倒序应用中/)).toBeTruthy();
  });

  // covers: BR-DE-STATE-001
  it("批量完成后不显示终态栏", () => {
    deStore.addDiff(diff("d1", "accepted"));
    deStore.setBatch("done");

    const { container } = render(<DiffAllActionsBar />);

    expect(container.firstChild).toBeNull();
    expect(screen.queryByText(/全部应用完成/)).toBeNull();
  });
});
}

// Migrated intact from src/components/de/DiffCard.test.tsx.
{
// DiffCard 经 deService→wsService 引入 invoke；渲染不触发调用，mock 以隔离。
const mocks = vi.hoisted(() => ({ revealBlock: vi.fn(() => "located") }));
vi.mock("../../services/edLocate", () => ({ revealBlock: mocks.revealBlock }));

afterEach(() => {
  cleanup();
  mocks.revealBlock.mockClear();
});

const base: DiffView = { diffId: "d1", blockId: "", relPath: "demo.md", title: "改写开头", before: "旧", after: "新", state: "pending" };
const renderCard = (p: Partial<DiffView>) => render(<DiffCard diff={{ ...base, ...p }} />);
const card = (p: Partial<DiffView>): DiffView => ({ ...base, ...p });

describe("DiffCard 样式变更摘要（PI-ED-11 · D-3 方案A）", () => {
  // covers: BR-DE-DATA-002
  it("styleOps 存在 → 默认仅显示摘要，展开后渲染样式标签", () => {
    renderCard({ styleOps: ["加粗 [2–4]", "颜色 #ff0000 [5–9]"] });
    expect(screen.getByText("样式 2 项")).toBeTruthy();
    expect(screen.queryByText("加粗 [2–4]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("加粗 [2–4]")).toBeTruthy();
    expect(screen.getByText("颜色 #ff0000 [5–9]")).toBeTruthy();
    cleanup();
    renderCard({});
    expect(screen.queryByText(/加粗/)).toBeNull();
  });
});

describe("DiffCard 结构化块摘要", () => {
  // covers: BR-DE-DATA-002
  it("按独立 blockId 展示每个节点的精确前后文本", () => {
    renderCard({
      patchKind: "block_ops",
      blockId: "p-1",
      blockOpsPayload: {
        payloadVersion: 1,
        base: { sessionVersion: 7, contentHash: "h7" },
        operations: [
          {
            op: "replace_node",
            blockId: "p-1",
            fingerprint: "fp-1",
            expectedNodeType: "paragraph",
            beforeNode: { type: "paragraph", attrs: { blockId: "p-1" }, content: [{ type: "text", text: "第一条" }] },
            afterNode: { type: "paragraph", attrs: { blockId: "p-1" }, content: [{ type: "text", text: "新第一条" }] },
          },
          {
            op: "replace_node",
            blockId: "p-2",
            fingerprint: "fp-2",
            expectedNodeType: "paragraph",
            beforeNode: { type: "paragraph", attrs: { blockId: "p-2" }, content: [{ type: "text", text: "第二条" }] },
            afterNode: { type: "paragraph", attrs: { blockId: "p-2" }, content: [{ type: "text", text: "新第二条" }] },
          },
        ],
      },
    });
    expect(screen.getByText("修改 2 处")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("p-1 · paragraph")).toBeTruthy();
    expect(screen.getByText("p-2 · paragraph")).toBeTruthy();
    expect(screen.getByText("第一条")).toBeTruthy();
    expect(screen.getByText("新第二条")).toBeTruthy();
  });
});

describe("DiffCard 表格结构摘要（BDOCX-TABLE-AGENT-EDIT-01）", () => {
  // covers: BR-DE-DATA-002
  it("tableOps 存在时显示结构操作数量，展开后显示逐项语义和前后网格尺寸", () => {
    renderCard({
      patchKind: "table_ops",
      tableOps: ["在第 3 行前插入一行", "设为首行表头"],
      tableBefore: { tableId: "t1", ordinal: 0, rows: 2, columns: 3, headerRow: false, columnWidths: [], moveDirections: [], fingerprint: "f", cells: [], capabilities: [] },
      tableAfter: { tableId: "t1", ordinal: 0, rows: 3, columns: 3, headerRow: true, columnWidths: [], moveDirections: [], fingerprint: "g", cells: [], capabilities: [] },
    });
    expect(screen.getByText("表格操作 2 项")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("在第 3 行前插入一行")).toBeTruthy();
    expect(screen.getByText("2×3 → 3×3")).toBeTruthy();
  });

  it("表格单元格文本修改展开后展示准确坐标与前后内容", () => {
    renderCard({
      patchKind: "table_ops",
      tableOps: ["更新 R1C1 内容"],
      tableOpsPayload: { tableId: "t1", fingerprint: "f", operations: [{ op: "set_cell_text", at: { row: 0, column: 0 }, text: "新值" }] },
      tableBefore: {
        tableId: "t1", ordinal: 0, rows: 1, columns: 1, headerRow: false, columnWidths: [120], moveDirections: [], fingerprint: "f",
        cells: [{ row: 0, column: 0, rowspan: 1, colspan: 1, text: "旧值", backgroundColor: null, contentKind: "plain_text" }], capabilities: ["set_cell_text"],
      },
      tableAfter: {
        tableId: "t1", ordinal: 0, rows: 1, columns: 1, headerRow: false, columnWidths: [120], moveDirections: [], fingerprint: "g",
        cells: [{ row: 0, column: 0, rowspan: 1, colspan: 1, text: "新值", backgroundColor: null, contentKind: "plain_text" }], capabilities: ["set_cell_text"],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("R1C1：旧值 → 新值")).toBeTruthy();
  });

  // covers: BR-ED-DATA-007
  // covers: BR-DE-DATA-002
  it("单元格底纹修改展开后显示准确坐标、前后色块和十六进制值", () => {
    const { container } = renderCard({
      patchKind: "table_ops",
      tableOps: ["设置 #FFE699 R1C1 底纹"],
      tableOpsPayload: {
        tableId: "t1",
        fingerprint: "f",
        operations: [{ op: "set_cell_background", at: { row: 0, column: 0 }, color: "#FFE699" }],
      },
      tableBefore: {
        tableId: "t1", ordinal: 0, rows: 1, columns: 1, headerRow: false, columnWidths: [120], moveDirections: [], fingerprint: "f",
        cells: [{ row: 0, column: 0, rowspan: 1, colspan: 1, text: "内容", backgroundColor: null, contentKind: "rich_content" }],
        capabilities: ["set_cell_background"],
      },
      tableAfter: {
        tableId: "t1", ordinal: 0, rows: 1, columns: 1, headerRow: false, columnWidths: [120], moveDirections: [], fingerprint: "g",
        cells: [{ row: 0, column: 0, rowspan: 1, colspan: 1, text: "内容", backgroundColor: "#FFE699", contentKind: "rich_content" }],
        capabilities: ["set_cell_background"],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("R1C1")).toBeTruthy();
    expect(screen.getByText("无底纹")).toBeTruthy();
    expect(screen.getByText("#FFE699")).toBeTruthy();
    expect(screen.getByLabelText("新底纹 #FFE699")).toBeTruthy();
    expect(container.querySelector(".diffcard-table-shading-swatch[style*=\"background-color\"]")).not.toBeNull();
  });
});

describe("DiffCard 图片结构摘要（BDOCX-IMAGE-AGENT-EDIT-01）", () => {
  // covers: BR-DE-DATA-002, BR-ED-DATA-003
  it("逐项展示插入来源、锚、alt、尺寸、哈希和前后图片实例数", () => {
    renderCard({
      patchKind: "image_ops",
      imageOps: ["插入 images/cover.png · 锚点后"],
      imageOpsPayload: {
        base: { sessionVersion: 4, contentHash: "h4" },
        operations: [{
          op: "insert_image",
          anchorBlockId: "b1",
          position: "after",
          assetId: "asset_cover",
          sourcePath: "images/cover.png",
          sourceHash: "a".repeat(64),
          mediaRef: `media/binder-project-${"a".repeat(64)}.png`,
          alt: "封面",
          width: 320,
        }],
      },
      imageBefore: [],
      imageAfter: [{
        imageId: "image_0_abcd",
        fingerprint: "abcd",
        ordinal: 0,
        blockId: "b-new",
        imagePos: 2,
        standalone: true,
        alt: "封面",
        width: "320",
        height: null,
        mediaRef: `media/binder-project-${"a".repeat(64)}.png`,
        projectSourcePath: "images/cover.png",
        projectSourceHash: "a".repeat(64),
        alignment: "left",
        capabilities: ["delete_image", "resize_image", "move_image", "set_image_layout"],
        resizeBounds: { min: 40, max: 800 },
        moveDirections: [],
      }],
    });
    expect(screen.getByText("图片操作 1 项")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("图片实例：0 → 1")).toBeTruthy();
    expect(screen.getByText("插入图片 · images/cover.png")).toBeTruthy();
    expect(screen.getByText("位置：Block b1 之后")).toBeTruthy();
    expect(screen.getByText("替代文本：封面")).toBeTruthy();
    expect(screen.getByText("宽度：320px")).toBeTruthy();
    expect(screen.getByText(`来源哈希：${"a".repeat(64)}`)).toBeTruthy();
    expect(screen.getByText("结果：已生成图片实例 image_0_abcd")).toBeTruthy();
  });

  // covers: BR-DE-DATA-002
  it("删除操作明确展示原图片状态且声明保留项目源文件", () => {
    const beforeImage: DocumentImageSnapshot = {
      imageId: "image_0_abcd",
      fingerprint: "abcd",
      ordinal: 0,
      blockId: "b-img",
      imagePos: 2,
      standalone: true,
      alt: "旧图",
      width: "240",
      height: null,
      mediaRef: "media/image1.png",
      projectSourcePath: "images/old.png",
      projectSourceHash: "b".repeat(64),
      alignment: "left" as const,
      capabilities: ["delete_image", "resize_image", "move_image", "set_image_layout"],
      resizeBounds: { min: 40, max: 800 },
      moveDirections: ["down"],
    };
    renderCard({
      patchKind: "image_ops",
      imageOps: ["删除图片 image_0_abcd"],
      imageOpsPayload: {
        base: { sessionVersion: 4, contentHash: "h4" },
        operations: [{ op: "delete_image", imageId: "image_0_abcd", fingerprint: "abcd" }],
      },
      imageBefore: [beforeImage],
      imageAfter: [],
    });
    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("删除文档图片 · image_0_abcd")).toBeTruthy();
    expect(screen.getByText("原位置：Block b-img")).toBeTruthy();
    expect(screen.getByText("原项目来源：images/old.png")).toBeTruthy();
    expect(screen.getByText(`原来源哈希：${"b".repeat(64)}`)).toBeTruthy();
    expect(screen.getByText("项目源文件：保留，不执行删除")).toBeTruthy();
    expect(screen.getByText("结果：文档图片节点已移除")).toBeTruthy();
  });

  it("缩放、移动和段落对齐展示准确的前后值", () => {
    const snapshot = (
      imageId: string,
      fingerprint: string,
      ordinal: number,
      width: string,
      alignment: "left" | "center" | "right",
    ): DocumentImageSnapshot => ({
      imageId,
      fingerprint,
      ordinal,
      blockId: `b-${imageId}`,
      imagePos: ordinal + 1,
      standalone: true,
      alt: null,
      width,
      height: null,
      mediaRef: `media/${imageId}.png`,
      projectSourcePath: null,
      projectSourceHash: null,
      alignment,
      capabilities: ["delete_image", "resize_image", "move_image", "set_image_layout"],
      resizeBounds: { min: 40, max: 800 },
      moveDirections: ["up", "down"],
    });
    renderCard({
      patchKind: "image_ops",
      imageOps: ["缩放图片 image_resize", "向下移动图片 image_move", "图片 image_align 设为居中"],
      imageOpsPayload: {
        base: { sessionVersion: 4, contentHash: "h4" },
        operations: [
          { op: "resize_image", imageId: "image_resize", fingerprint: "resize-old", width: 240 },
          { op: "move_image", imageId: "image_move", fingerprint: "move-old", direction: "down" },
          { op: "set_image_layout", imageId: "image_align", fingerprint: "align-old", alignment: "center" },
        ],
      },
      imageBefore: [
        snapshot("image_resize", "resize-old", 0, "160", "left"),
        snapshot("image_move", "move-old", 1, "200", "left"),
        snapshot("image_align", "align-old", 2, "200", "left"),
      ],
      imageAfter: [
        snapshot("image_resize", "resize-new", 0, "240", "left"),
        snapshot("image_move", "move-new", 2, "200", "left"),
        snapshot("image_align", "align-new", 1, "200", "center"),
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: /展开详情/ }));
    expect(screen.getByText("缩放图片 · image_resize")).toBeTruthy();
    expect(screen.getByText("宽度：160 → 240")).toBeTruthy();
    expect(screen.getByText("移动图片 · image_move")).toBeTruthy();
    expect(screen.getByText("方向：向下")).toBeTruthy();
    expect(screen.getByText("文档流位置：第 2 张 → 第 3 张")).toBeTruthy();
    expect(screen.getByText("图片段落对齐 · image_align")).toBeTruthy();
    expect(screen.getByText("对齐：left → center")).toBeTruthy();
  });
});

describe("DiffCard 8 状态渲染（互斥）", () => {
  // covers: BR-DE-DATA-002
  it("默认紧凑态按标题、位置、红删、绿增、操作五行渲染；无位置信息时不渲染位置行", () => {
    const { container } = renderCard({ state: "pending", blockId: "b1", locationLabel: "Block 1" });
    expect(container.querySelector(".diffcard-row-title")).not.toBeNull();
    expect(container.querySelector(".diffcard-row-location")).not.toBeNull();
    expect(container.querySelector(".diffcard-row-before")).not.toBeNull();
    expect(container.querySelector(".diffcard-row-after")).not.toBeNull();
    expect(container.querySelector(".diffcard-row-actions")).not.toBeNull();
    expect(container.querySelector(".diffcard-detail")).toBeNull();

    cleanup();
    const { container: noLocation } = renderCard({ state: "pending", blockId: "", locationLabel: undefined });
    expect(noLocation.querySelector(".diffcard-row-location")).toBeNull();

    cleanup();
    const { container: fallbackOnly } = renderCard({
      state: "accepted",
      blockId: "",
      title: "11_项目介绍_文档清单与概述_v2.docx",
      relPath: "11_项目介绍_文档清单与概述_v2.docx",
      locationLabel: "历史修改建议",
    });
    expect(fallbackOnly.querySelector(".diffcard-row-location")).toBeNull();
  });

  it("pending：待确认 badge + 接受/拒绝", () => {
    renderCard({ state: "pending" });
    expect(screen.getByText("待确认")).toBeTruthy();
    expect((screen.getByRole("button", { name: /接受/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: /拒绝/ })).toBeTruthy();
  });

  it("pending 预览排队：明确尚未应用，接受按钮和右键裁决均不可用", () => {
    const { container } = renderCard({ state: "pending", draftPreviewState: "queued" });

    expect(screen.queryByText(/正在等待编辑器预览；尚未写入文件/)).toBeNull();
    expect((screen.getByRole("button", { name: "预览准备中…" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.contextMenu(container.querySelector(".diffcard") as HTMLElement, { clientX: 5, clientY: 6 });
    expect(screen.queryByRole("menuitem", { name: "接受" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "拒绝" })).toBeNull();
  });

  it("pending 不重复展示裁决说明，未应用失败预览保留未改动事实", () => {
    const { rerender } = render(<DiffCard diff={card({ state: "pending", draftPreviewState: "applied" })} />);
    expect(screen.queryByText(/编辑器预览已显示；接受将确认，保存后才写入文件/)).toBeNull();

    rerender(<DiffCard diff={card({
      state: "error",
      draftPreviewState: "failed",
      errorCode: "ED_BLOCK_OPERATION_RESULT_MISMATCH",
    })} />);
    expect(screen.getByText(/编辑器预览未应用，文档未因该建议改变/)).toBeTruthy();
  });

  it("conflict：接受禁用 + 显示冲突对象", () => {
    renderCard({ state: "conflict", conflictWith: "d5" });
    expect(screen.getByText("冲突")).toBeTruthy();
    expect((screen.getByRole("button", { name: /接受/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/d5/)).toBeTruthy();
  });

  it("expired：原因引导文案 + 重新生成", () => {
    renderCard({ state: "expired", expiredReason: "external_file_changed" });
    expect(screen.getByText("已失效")).toBeTruthy();
    expect(screen.getByText(/文件在磁盘上被外部修改/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /重新生成/ })).toBeTruthy();
  });

  it("未应用 error：保留错误码并提示重新生成，不把接受动作伪装成重试", () => {
    renderCard({ state: "error", errorCode: "WS_APPLY_REPLACE_FAILED" });
    expect(screen.getByText(/WS_APPLY_REPLACE_FAILED/)).toBeTruthy();
    expect(screen.getByText("需重新生成修改建议")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /重试/ })).toBeNull();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });

  it("已应用 error：保留持久化重试入口", () => {
    renderCard({ state: "error", errorCode: "DE_ACCEPT_FAILED", draftApplied: true });
    expect(screen.getByRole("button", { name: /重试/ })).toBeTruthy();
  });

  it("accepted：旧落盘路径显示时间轴号", () => {
    const { container } = renderCard({ state: "accepted", timelineSeq: 101 });
    expect(screen.getByText("已接受")).toBeTruthy();
    expect(screen.getByText(/时间轴 #101/)).toBeTruthy();
    expect(container.querySelector(".diffcard-accepted")).not.toBeNull();
  });

  it("accepted：编辑器草稿路径显示待保存或已保存", () => {
    const { rerender } = render(<DiffCard diff={card({ state: "accepted", draftApplied: true })} />);
    expect(screen.getByText(/已接受 · 待保存/)).toBeTruthy();
    rerender(<DiffCard diff={card({ state: "accepted", draftApplied: true, draftSaved: true })} />);
    expect(screen.getByText("已保存")).toBeTruthy();
  });

  // covers: BR-SYS-DATA-005, BR-SYS-STATE-005
  it("历史终态：明确区分已保存、异常退出失效与已接受但内容丢弃", () => {
    const { rerender } = render(<DiffCard diff={card({ state: "accepted", readonly: true, effectStatus: "saved" })} />);
    expect(screen.getByText("已接受并保存")).toBeTruthy();

    rerender(<DiffCard diff={card({ state: "expired", readonly: true, terminalReason: "abnormal_exit" })} />);
    expect(screen.getByText("因上次异常退出已失效")).toBeTruthy();

    rerender(<DiffCard diff={card({ state: "accepted", readonly: true, effectStatus: "discarded_on_abnormal_exit" })} />);
    expect(screen.getByText("已接受，但未保存内容已丢弃")).toBeTruthy();
  });

  it("validating/applying：过渡态显示处理中（按钮禁用）", () => {
    const { container } = renderCard({ state: "applying" });
    expect(screen.getByText("写入中")).toBeTruthy();
    expect(container.querySelector(".diffcard-progress")).not.toBeNull();
    expect((screen.getByRole("button", { name: /处理中/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("rejected：弱化终态 class", () => {
    const { container } = renderCard({ state: "rejected" });
    expect(container.querySelector(".diffcard-rejected")).not.toBeNull();
  });

  it("before/after 内容渲染", () => {
    renderCard({ state: "pending", before: "原文X", after: "新文Y" });
    expect(screen.getByText(/原文X/)).toBeTruthy();
    expect(screen.getByText(/新文Y/)).toBeTruthy();
  });

  it("长 before/after 默认短预览，点击红删绿增内容展开，再次点击或点击非展开区自动关闭", () => {
    const long = `第一行\n${"长文本".repeat(90)}`;
    const { container } = renderCard({ state: "pending", before: long, after: "新文" });
    const beforeLine = container.querySelector(".diffcard-before");
    expect(beforeLine?.textContent).not.toContain(long);
    expect(screen.queryByRole("button", { name: "展开" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "展开详情" }));
    expect(container.querySelector(".diffcard-detail")?.textContent).toContain(long);
    expect(beforeLine?.textContent).not.toContain(long);

    fireEvent.click(screen.getByRole("button", { name: "收起详情" }));
    expect(container.querySelector(".diffcard-detail")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "展开详情" }));
    expect(container.querySelector(".diffcard-detail")).not.toBeNull();
    fireEvent.mouseDown(container.querySelector(".diffcard-title") as HTMLElement);
    expect(container.querySelector(".diffcard-detail")).toBeNull();
  });

  it("有 blockId 时显示定位按钮并调用编辑器锚定位", () => {
    renderCard({ blockId: "b1", locationLabel: "Block 1" });
    expect(screen.getByText(/demo.md · Block 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "定位" }));
    expect(mocks.revealBlock).toHaveBeenCalledWith("b1");
  });

  it("定位失败显示锚失效提示，后续成功定位会清除提示", () => {
    mocks.revealBlock.mockReturnValueOnce("anchor_lost").mockReturnValueOnce("located");
    renderCard({ blockId: "b1" });
    fireEvent.click(screen.getByRole("button", { name: "定位" }));
    expect(screen.getByText(/目标块已不可定位/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "定位" }));
    expect(screen.queryByText(/目标块已不可定位/)).toBeNull();
  });

  it("blockId 变化时清除上一锚的定位失败提示", () => {
    mocks.revealBlock.mockReturnValueOnce("anchor_lost");
    const { rerender } = render(<DiffCard diff={card({ blockId: "b1" })} />);
    fireEvent.click(screen.getByRole("button", { name: "定位" }));
    expect(screen.getByText(/目标块已不可定位/)).toBeTruthy();
    rerender(<DiffCard diff={card({ blockId: "b2" })} />);
    expect(screen.queryByText(/目标块已不可定位/)).toBeNull();
  });

  it("AG-TBL-05: 跨文档/无头会话 DiffCard 点击定位自动切换并打开目标文档后再定位", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockResolvedValue({ correlation_id: "c-ag05", result: { ok: true } });
    const { edStore } = await import("../../store/edStore");
    const { tabsStore } = await import("../../store/tabsStore");
    edStore.reset();
    tabsStore.reset();
    // 模拟当前打开文档 A，而 DiffCard 指向未打开但已有无头会话的文档 B
    edStore.loadDoc("doc-a.draft.docx", '{"type":"doc","content":[]}', 1, null, "html", "html");
    edStore.loadHeadlessDoc("doc-b.draft.docx", '{"type":"doc","content":[]}', null, "html", "html");
    mocks.revealBlock.mockReturnValue("located");

    renderCard({ relPath: "doc-b.draft.docx", blockId: "b_tbl_B1", locationLabel: "表 A" });
    fireEvent.click(screen.getByRole("button", { name: "定位" }));

    await vi.waitFor(() => {
      expect(edStore.getSnapshot().openPath).toBe("doc-b.draft.docx");
      expect(tabsStore.getSnapshot().tabs.some((t) => t.kind === "doc" && t.path === "doc-b.draft.docx")).toBe(true);
      expect(mocks.revealBlock).toHaveBeenCalledWith("b_tbl_B1");
    });
    expect(screen.queryByText(/目标块已不可定位/)).toBeNull();
    edStore.reset();
    tabsStore.reset();
  });
});

describe("DiffCard 右键（CTX-MENU-01）", () => {
  it("ProposalBatch 尚未收齐时显示静态等待并禁止裁决", () => {
    const pending = card({
      proposalBatch: { id: "batch-1", groupIndex: 1, groupCount: 2 },
      patchKind: "block_ops",
      draftMode: "current_editor",
    });
    deStore.addDiff(pending);
    const { container } = render(<DiffCard diff={pending} />);

    expect(screen.getByText(/正在等待同批修改卡收齐/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /接受/ })).toBeNull();
    fireEvent.contextMenu(container.querySelector(".diffcard") as HTMLElement);
    expect(screen.queryByRole("menuitem", { name: "接受" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "拒绝" })).toBeNull();
  });

  it("pending 态右键弹出接受/拒绝菜单项", async () => {
    vi.mocked(invoke).mockResolvedValue({
      correlation_id: "c-de-ic07",
      result: { entry_id: "entry-de-ic07", version_seq: 1 },
    });
    const parentMenu = vi.fn();
    const { container } = render(
      <div onContextMenu={parentMenu}>
        <DiffCard diff={{ ...base, state: "pending" }} />
      </div>,
    );
    const card = container.querySelector(".diffcard") as HTMLElement;
    fireEvent.contextMenu(card, { clientX: 5, clientY: 6 });
    // SYS-IC-01：DiffCard 右键必须阻止冒泡，避免会话流外层 agent.message 菜单误触。
    expect(parentMenu).not.toHaveBeenCalled();
    expect(screen.getByRole("menuitem", { name: "接受" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "拒绝" })).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "接受" }));
    await waitFor(() => {
      expect(
        vi.mocked(invoke).mock.calls.some(([, args]) => JSON.stringify(args).includes("de.accept_diff")),
      ).toBe(true);
    });

    fireEvent.contextMenu(card, { clientX: 5, clientY: 6 });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "拒绝" }));
    await waitFor(() => {
      expect(
        vi.mocked(invoke).mock.calls.some(([, args]) => JSON.stringify(args).includes("de.reject_diff")),
      ).toBe(true);
    });

    // 导航/复制菜单项只在能力满足时出现，并复用既有真实动作。
    cleanup();
    const longAfter = "修改后的长内容。".repeat(24);
    const rich = renderCard({ blockId: "b1", after: longAfter });
    fireEvent.contextMenu(rich.container.querySelector(".diffcard") as HTMLElement, { clientX: 5, clientY: 6 });
    expect(screen.getByRole("menuitem", { name: "定位到文档" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "展开/收起详情" })).toBeTruthy();

    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "复制修改后内容" }));
    expect(writeText).toHaveBeenCalledWith(longAfter);
    if (clipboardDescriptor) {
      Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    } else {
      // @ts-expect-error 测试清理：jsdom 默认无 clipboard 属性。
      delete navigator.clipboard;
    }

    fireEvent.contextMenu(rich.container.querySelector(".diffcard") as HTMLElement, { clientX: 5, clientY: 6 });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "展开/收起详情" }));
    expect(screen.getByRole("button", { name: "收起详情" })).toBeTruthy();

    fireEvent.contextMenu(rich.container.querySelector(".diffcard") as HTMLElement, { clientX: 5, clientY: 6 });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "定位到文档" }));
    expect(mocks.revealBlock).toHaveBeenCalledWith("b1");
  });

  it("非 pending 态（accepted/rejected）右键不弹菜单", () => {
    for (const state of ["accepted", "rejected"] as const) {
      cleanup();
      const { container } = renderCard({ state });
      fireEvent.contextMenu(container.querySelector(".diffcard") as HTMLElement);
      expect(screen.queryByRole("menuitem", { name: "接受" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "拒绝" })).toBeNull();
    }
  });

  it("readonly pending 不弹菜单", () => {
    const { container } = renderCard({
      state: "pending",
      readonly: true,
      before: '<p data-docx-index="0" data-layout-section="section-0"></p>',
      after: '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{color:#000}</style></head><body><h1>项目介绍</h1><p>正文&nbsp;内容</p></body></html>',
    });
    const beforeLine = container.querySelector(".diffcard-before")?.textContent ?? "";
    const afterLine = container.querySelector(".diffcard-after")?.textContent ?? "";
    expect(beforeLine).toBe("（空）");
    expect(afterLine).toContain("项目介绍");
    expect(afterLine).toContain("正文 内容");
    expect(afterLine).not.toContain("<!DOCTYPE");
    expect(afterLine).not.toContain("<style>");
    expect(afterLine).not.toContain("data-docx-index");
    fireEvent.contextMenu(container.querySelector(".diffcard") as HTMLElement);
    expect(screen.queryByRole("menuitem", { name: "接受" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "拒绝" })).toBeNull();
  });

  it("M8: DiffList 对多批次卡片展示聚合状态摘要并支持折叠与展开", () => {
    const { container } = render(
      <DiffList
        diffs={[
          { ...base, diffId: "d-b1", state: "pending", proposalBatch: { id: "batch-1", groupIndex: 1, groupCount: 1 } },
          { ...base, diffId: "d-b2", state: "accepted", proposalBatch: { id: "batch-2", groupIndex: 1, groupCount: 1 } },
        ]}
      />,
    );
    expect(screen.getByText(/AI 修改建议 · 2（2 批 · 1 待裁决 · 1 已接受）/)).toBeTruthy();
    expect(container.querySelectorAll(".diffcard")).toHaveLength(2);

    const toggle = screen.getByRole("button", { name: "收起" });
    fireEvent.click(toggle);
    expect(container.querySelectorAll(".diffcard")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "展开 (2)" }));
    expect(container.querySelectorAll(".diffcard")).toHaveLength(2);
  });

  it("剥离 block_ops 内部块 ID 前缀（new_block_<uuid> / new_N / b_*），仅展示可读文本", () => {
    const { container } = renderCard({
      state: "pending",
      before: "b_p117: ",
      after: "new_block_be31df5c-be1e-4eba-b9f0-db946a1b2c3d: 日期：2022-08-99\nnew_2: 附加说明",
    });
    const beforeLine = container.querySelector(".diffcard-before")?.textContent ?? "";
    const afterLine = container.querySelector(".diffcard-after")?.textContent ?? "";
    expect(beforeLine).toBe("（空）");
    expect(afterLine).toBe("日期：2022-08-99 附加说明");
    expect(afterLine).not.toContain("new_block_");
    expect(afterLine).not.toContain("new_2:");
  });

  it("DiffCore P0: 主锚失效时自动回退 udeBatchPayload.affectedBlockIds 中的存活块并展示轻提示", () => {
    mocks.revealBlock.mockReturnValueOnce("anchor_lost").mockReturnValueOnce("located");
    renderCard({
      blockId: "b_deleted",
      patchKind: "ude_batch",
      udeBatchPayload: {
        operations: [],
        affectedBlockIds: ["b_deleted", "b_survivor"],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "定位" }));
    expect(mocks.revealBlock).toHaveBeenNthCalledWith(1, "b_deleted");
    expect(mocks.revealBlock).toHaveBeenNthCalledWith(2, "b_survivor");
    expect(screen.getByText(/原目标已变动，已定位到邻近区域/)).toBeTruthy();
    expect(screen.queryByText(/目标块已不可定位/)).toBeNull();
  });

  it("DiffCore P0: html_canvas 宿主适配器按 html_dom 锚点精准路由定位，不触发 TipTap revealBlock", async () => {
    const { edStore } = await import("../../store/edStore");
    const { tabsStore } = await import("../../store/tabsStore");
    const {
      registerDiffHostAdapter,
      resetDiffHostRegistryForTest,
      subscribeDiffHostReady,
    } = await import("../../diffCore");
    edStore.reset();
    tabsStore.reset();
    edStore.loadDoc("deck.html", "<div>hi</div>", 1, null, "html_file", "text");
    tabsStore.openDoc("deck.html");
    const locateSpy = vi.fn(async () => ({ status: "located" as const, resolvedTarget: "sid:42" }));
    registerDiffHostAdapter({
      hostKind: "html_canvas",
      previewMode: "in_place_draft",
      isReady: (relPath) => relPath === "deck.html",
      onReady: (listener) => subscribeDiffHostReady("html_canvas", listener),
      locate: locateSpy,
    });
    try {
      renderCard({
        relPath: "deck.html",
        blockId: "",
        hostKind: "html_canvas",
        anchor: { kind: "html_dom", primarySid: 42, fallbackSids: [41], line: 18 },
        locationLabel: "HTML-UDE 原子修改（1 项操作）",
      });
      fireEvent.click(screen.getByRole("button", { name: "定位" }));
      await vi.waitFor(() => {
        expect(locateSpy).toHaveBeenCalledWith("deck.html", {
          kind: "html_dom",
          primarySid: 42,
          fallbackSids: [41],
          line: 18,
        });
      });
      expect(mocks.revealBlock).not.toHaveBeenCalled();
      expect(screen.queryByText(/目标块已不可定位/)).toBeNull();
    } finally {
      resetDiffHostRegistryForTest();
      edStore.reset();
      tabsStore.reset();
    }
  });

  it("DiffCore P0: 纯 document_scope 锚点显示「打开文档」并按宿主就绪信号完成切换", async () => {
    const { edStore } = await import("../../store/edStore");
    const { tabsStore } = await import("../../store/tabsStore");
    edStore.reset();
    tabsStore.reset();
    edStore.loadDoc("header-only.docx", "<p>hdr</p>", 1, null, "html", "html");
    edStore.loadDoc("other.docx", "<p>other</p>", 1, null, "html", "html");
    tabsStore.openDoc("other.docx");
    renderCard({
      relPath: "header-only.docx",
      blockId: "",
      anchor: { kind: "document_scope", domain: "header_footer:default" },
      locationLabel: "页眉修改",
    });
    fireEvent.click(screen.getByRole("button", { name: "打开文档" }));
    await vi.waitFor(() => {
      expect(tabsStore.getSnapshot().tabs.some((t) => t.kind === "doc" && t.path === "header-only.docx")).toBe(true);
    });
    expect(screen.queryByText(/目标块已不可定位/)).toBeNull();
    edStore.reset();
    tabsStore.reset();
  });

  it("DiffCore P2: sheet 与 pptx 宿主适配器按 sheet_range / pptx_shape 锚点精准路由定位", async () => {
    const { edStore } = await import("../../store/edStore");
    const { tabsStore } = await import("../../store/tabsStore");
    const {
      registerDiffHostAdapter,
      resetDiffHostRegistryForTest,
      subscribeDiffHostReady,
    } = await import("../../diffCore");
    const sheetLocate = vi.fn(async () => ({ status: "located" as const, resolvedTarget: "Sheet1!B2:D5" }));
    const pptxLocate = vi.fn(async () => ({ status: "located" as const, resolvedTarget: "slide:2#sp-9" }));

    registerDiffHostAdapter({
      hostKind: "sheet",
      previewMode: "isolated_overlay",
      isReady: (relPath) => relPath === "budget.draft.xlsx",
      onReady: (listener) => subscribeDiffHostReady("sheet", listener),
      locate: sheetLocate,
    });
    registerDiffHostAdapter({
      hostKind: "pptx",
      previewMode: "isolated_overlay",
      isReady: (relPath) => relPath === "pitch.draft.pptx",
      onReady: (listener) => subscribeDiffHostReady("pptx", listener),
      locate: pptxLocate,
    });

    try {
      edStore.reset();
      tabsStore.reset();
      edStore.loadDoc("budget.draft.xlsx", "", 1, null, "text", "text");
      tabsStore.openDoc("budget.draft.xlsx");
      const { unmount } = renderCard({
        relPath: "budget.draft.xlsx",
        blockId: "",
        hostKind: "sheet",
        anchor: { kind: "sheet_range", sheetId: "s1", sheetName: "Sheet1", rangeA1: "B2:D5" },
        locationLabel: "Sheet1!B2:D5",
      });
      fireEvent.click(screen.getByRole("button", { name: "定位" }));
      await vi.waitFor(() => {
        expect(sheetLocate).toHaveBeenCalledWith("budget.draft.xlsx", {
          kind: "sheet_range",
          sheetId: "s1",
          sheetName: "Sheet1",
          rangeA1: "B2:D5",
        });
      });
      unmount();

      edStore.loadDoc("pitch.draft.pptx", "", 1, null, "text", "text");
      tabsStore.openDoc("pitch.draft.pptx");
      renderCard({
        relPath: "pitch.draft.pptx",
        blockId: "",
        patchKind: "pptx_operation",
        hostKind: "pptx",
        anchor: { kind: "pptx_shape", slideIndex: 2, slideId: "ppt/slides/slide3.xml", shapeId: "sp-9" },
        locationLabel: "第 3 页 · 标题框",
      });
      fireEvent.click(screen.getByRole("button", { name: "定位" }));
      await vi.waitFor(() => {
        expect(pptxLocate).toHaveBeenCalledWith("pitch.draft.pptx", {
          kind: "pptx_shape",
          slideIndex: 2,
          slideId: "ppt/slides/slide3.xml",
          shapeId: "sp-9",
        });
      });
      expect(mocks.revealBlock).not.toHaveBeenCalled();
    } finally {
      resetDiffHostRegistryForTest();
      edStore.reset();
      tabsStore.reset();
    }
  });

  // covers: BR-DE-STATE-001, BR-DE-DATA-002
  it("F4（DIFF-P1-13）：superseded_by_diff 卡片展示「已合并覆盖」与跳转按钮，不误报手动编辑或重新生成", () => {
    const supersededCard: DiffView = {
      diffId: "d-old",
      blockId: "b_p_1",
      relPath: "Q3.draft.docx",
      title: "正文撰写",
      before: "旧",
      after: "新",
      state: "expired",
      expiredReason: "superseded_by_diff",
      supersededByDiffId: "d-new",
      proposalBatch: { id: "b1", groupIndex: 1, groupCount: 1 },
    };
    const nextCard: DiffView = {
      diffId: "d-new",
      blockId: "b_p_1",
      relPath: "Q3.draft.docx",
      title: "样式排版",
      before: "新",
      after: "新",
      state: "pending",
      proposalBatch: { id: "b2", groupIndex: 1, groupCount: 1 },
    };
    deStore.addDiff(supersededCard);
    deStore.addDiff(nextCard);

    render(<DiffCard diff={supersededCard} />);

    expect(screen.getByText("已合并覆盖")).toBeTruthy();
    expect(screen.getByText(/已被后续修改合并覆盖/)).toBeTruthy();
    expect(screen.queryByText(/原文已被手动编辑/)).toBeNull();
    expect(screen.queryByRole("button", { name: "重新生成" })).toBeNull();
    expect(screen.getByRole("button", { name: "查看后续修改" })).toBeTruthy();
  });

  // covers: BR-DE-DATA-002
  it("F4（DIFF-P1-14）：纯样式与页眉页脚 ude_batch 卡片紧凑态展示样式摘要标签，展开展示逐项操作明细", () => {
    renderCard({
      diffId: "d-ude-style",
      blockId: "b_p_1",
      relPath: "Q3.draft.docx",
      patchKind: "ude_batch",
      title: "样式与页眉页脚修改",
      before: "Q3 业务复盘汇报",
      after: "Q3 业务复盘汇报",
      udeBatchPayload: {
        operations: [
          { op: "block.format", blockId: "b_p_1", patch: { alignment: "center", lineHeight: 1.5 } } as never,
          { op: "headerFooter.set", kind: "header", sectionIndex: 0, slot: "default", paragraphs: ["内部机密"] } as never,
        ],
        affectedBlockIds: ["b_p_1"],
        affectedDomains: ["body", "headersFooters"],
      },
    });

    expect(screen.getByText(/样式与版式修改（2 项）/)).toBeTruthy();
    expect(screen.getByText("居中对齐")).toBeTruthy();
    expect(screen.getByText("页眉(默认)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "展开详情" }));
    expect(screen.getByText(/设置第 1 节·默认页眉：「内部机密」/)).toBeTruthy();
  });

  // covers: BR-CORE-STATE-002
  it("W3（DIFF-P2-03）：后台 SM-WS-02 ApplyError（可重试错误码）保留重试按钮，WS_SAVE_CONFLICT 不允许重试", () => {
    const { rerender } = render(
      <DiffCard
        diff={card({
          diffId: "bg-err-1",
          draftMode: "background",
          draftApplied: false,
          state: "error",
          errorCode: "WS_DB_ERROR",
        })}
      />,
    );
    expect(screen.getByRole("button", { name: /重试/ })).toBeTruthy();

    rerender(
      <DiffCard
        diff={card({
          diffId: "bg-err-1",
          draftMode: "background",
          draftApplied: false,
          state: "error",
          errorCode: "WS_SAVE_CONFLICT",
        })}
      />,
    );
    expect(screen.queryByRole("button", { name: /重试/ })).toBeNull();
  });

  // covers: BR-DE-DATA-001, BR-DE-DATA-002, BR-DE-DATA-003, BR-DE-STATE-001
  it("W4（AUTOMATION_GAP-02 · F4 黄金链路）：AgentTurn 连续 4 次暂存→重叠取代→纯样式摘要→DiffAwareness→DiffCard 裁决全账目闭环", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const { edStore } = await import("../../store/edStore");
    const { acceptDiff, expireOverlappingPendingDiffs } = await import("../../services/deService");
    const { projectAgentDiffAwareness, projectSupersededDiffLinks } = await import("../../diffCore");

    deStore.reset();
    edStore.reset();
    edStore.loadDoc("Q3 业务复盘汇报.docx", "{\"type\":\"doc\",\"content\":[]}", 1, null, "html", "html");

    const expiredRecords: Array<{ diffId: string; supersededByDiffId?: string }> = [];
    const acceptedRecords: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: Record<string, unknown> } })?.request;
      if (req?.command === "de.expire_diff") {
        expiredRecords.push({
          diffId: String(req.params?.diffId ?? ""),
          supersededByDiffId: req.params?.supersededByDiffId ? String(req.params.supersededByDiffId) : undefined,
        });
        return { correlation_id: "c", result: { expired: true } };
      }
      if (req?.command === "de.accept_draft_diff") {
        const diffId = String(req.params?.diffId ?? "");
        acceptedRecords.push(diffId);
        deStore.applyBackendState(diffId, "Accepted", true);
        return { correlation_id: "c", result: { accepted: true } };
      }
      return { correlation_id: "c", result: {} };
    });

    const relPath = "Q3 业务复盘汇报.docx";
    // 1. 建档初始内容（空文档归一化，不透出 ProseMirror JSON）
    deStore.addDiff({
      diffId: "diff_417b69da",
      blockId: "",
      relPath,
      patchKind: "replace_document",
      title: "建档初始内容",
      before: "{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\"}]}",
      after: "Q3 业务复盘汇报",
      state: "pending",
      draftApplied: true,
      proposalBatch: { id: "batch-1", groupIndex: 1, groupCount: 1 },
    });

    // 2. docx_edit #1（命中正文块 b_p_1 → 取代建档 replace_document 卡）
    deStore.addDiff({
      diffId: "diff_183b3d4c",
      blockId: "b_p_1",
      relPath,
      patchKind: "ude_batch",
      title: "正文扩写",
      before: "Q3 业务复盘汇报",
      after: "Q3 业务复盘汇报（定稿）",
      state: "pending",
      draftApplied: true,
      udeBatchPayload: {
        operations: [{ op: "block.update", blockId: "b_p_1", text: "Q3 业务复盘汇报（定稿）" } as never],
        affectedBlockIds: ["b_p_1"],
        affectedDomains: ["body"],
      },
      proposalBatch: { id: "batch-2", groupIndex: 1, groupCount: 1 },
    });
    await expireOverlappingPendingDiffs(relPath, ["diff_183b3d4c"], ["b_p_1"], false);

    // 3. docx_edit #2（纯样式 + 页眉页脚修改，命中 b_p_1 → 取代 diff_183b3d4c）
    deStore.addDiff({
      diffId: "diff_c5be0b0f",
      blockId: "b_p_1",
      relPath,
      patchKind: "ude_batch",
      title: "样式与页眉页脚排版",
      before: "Q3 业务复盘汇报（定稿）",
      after: "Q3 业务复盘汇报（定稿）",
      state: "pending",
      draftApplied: true,
      udeBatchPayload: {
        operations: [
          { op: "block.format", blockId: "b_p_1", patch: { alignment: "center", lineHeight: 1.5 } } as never,
          { op: "headerFooter.set", kind: "header", sectionIndex: 0, slot: "default", paragraphs: ["内部机密"] } as never,
        ],
        affectedBlockIds: ["b_p_1"],
        affectedDomains: ["body", "headersFooters"],
      },
      proposalBatch: { id: "batch-3", groupIndex: 1, groupCount: 1 },
    });
    await expireOverlappingPendingDiffs(relPath, ["diff_c5be0b0f"], ["b_p_1"], false);

    // 4. docx_edit #3（独立非重叠块 b_p_2 → 与 diff_c5be0b0f 并存）
    deStore.addDiff({
      diffId: "diff_19a5d9da",
      blockId: "b_p_2",
      relPath,
      patchKind: "ude_batch",
      title: "补充结论段",
      before: "待补充",
      after: "Q3 达成率 112%",
      state: "pending",
      draftApplied: true,
      udeBatchPayload: {
        operations: [{ op: "block.update", blockId: "b_p_2", text: "Q3 达成率 112%" } as never],
        affectedBlockIds: ["b_p_2"],
        affectedDomains: ["body"],
      },
      proposalBatch: { id: "batch-4", groupIndex: 1, groupCount: 1 },
    });
    await expireOverlappingPendingDiffs(relPath, ["diff_19a5d9da"], ["b_p_2"], false);

    // 校验账目守恒：4 产 = 2 活跃 pending + 2 superseded_by_diff，零静默消失
    const snap = deStore.getSnapshot().diffs;
    expect(snap).toHaveLength(4);
    expect(snap.filter((d) => d.state === "pending").map((d) => d.diffId)).toEqual(["diff_c5be0b0f", "diff_19a5d9da"]);
    expect(expiredRecords).toEqual([
      { diffId: "diff_417b69da", supersededByDiffId: "diff_183b3d4c" },
      { diffId: "diff_183b3d4c", supersededByDiffId: "diff_c5be0b0f" },
    ]);

    // 校验 DiffAwareness 与 supersededDiffs 因果链
    const awareness = projectAgentDiffAwareness({ relPath, onlyPending: true });
    expect(awareness).toHaveLength(2);
    expect(awareness.find((p) => p.diffId === "diff_c5be0b0f")?.afterSummary).toContain("样式与版式修改");
    expect(projectSupersededDiffLinks(relPath)).toEqual([
      { diffId: "diff_417b69da", supersededByDiffId: "diff_183b3d4c", relPath, locationLabel: "" },
      { diffId: "diff_183b3d4c", supersededByDiffId: "diff_c5be0b0f", relPath, locationLabel: "" },
    ]);

    // 渲染全部 4 张 DiffCard：验证覆盖区分、样式可视化与无原始 JSON 泄漏
    const { container } = render(
      <div>
        {snap.map((item) => (
          <DiffCard key={item.diffId} diff={item} />
        ))}
      </div>,
    );
    expect(screen.getAllByText("已合并覆盖")).toHaveLength(2);
    expect(screen.queryByText(/原文已被手动编辑/)).toBeNull();
    expect(container.textContent).not.toContain('"type":"doc"');
    expect(screen.getByText("居中对齐")).toBeTruthy();
    expect(screen.getByText("页眉(默认)")).toBeTruthy();

    // 裁决 2 张活跃卡片 → 全部进入 accepted，待审清零
    await acceptDiff("diff_c5be0b0f");
    await acceptDiff("diff_19a5d9da");
    expect(acceptedRecords).toEqual(["diff_c5be0b0f", "diff_19a5d9da"]);
    expect(deStore.getSnapshot().diffs.filter((d) => d.state === "pending")).toHaveLength(0);
    expect(deStore.getSnapshot().diffs.filter((d) => d.state === "accepted")).toHaveLength(2);
  });

  // covers: BR-DE-DATA-003
  // covers: BR-DE-STATE-001
  it("Wave 2（F1）：局部重叠保留的 pending DiffCard 展示已覆盖/残余计数且保留接受与拒绝操作", () => {
    renderCard({
      diffId: "diff_2603684c",
      title: "7 项复合修改",
      state: "pending",
      supersededTargetKeys: ["b_x_B96B5899"],
      residualTargetKeys: ["b_cover", "b_callout", "b_del1", "b_del2", "b_del3", "b_del4"],
      partialOverlapByDiffIds: ["diff_4ee28501"],
    });
    expect(screen.getByText(/1 处已由后续修改覆盖，其余 6 处仍待裁决/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /接受/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /拒绝/ })).toBeTruthy();
  });
});
}
