/**
 * 形状对象模型（ED-X-R-06 #6f / ED-X-R-07 架构第一步）。
 *
 * 目的：把 DrawingML 形状（`w:drawing` → `wps:wsp`）抽象成与编辑器无关的稳定模型，
 * 供读取（OOXML → 模型）、渲染（模型 → 节点 attrs）、写回（模型 → OOXML）三处共用。
 * 本切片只定义模型与校验/换算，不接入编辑器与原生写回。
 */

/** 只支持少量预设形状：矩形、圆角矩形、椭圆、直线、箭头。 */
export type ShapePreset = "rect" | "roundRect" | "ellipse" | "line" | "arrow";

export const SHAPE_PRESETS: readonly ShapePreset[] = ["rect", "roundRect", "ellipse", "line", "arrow"];

/** 锚定方式：行内（随文字）与浮动（绝对定位）。浮动需要环绕属性。 */
export type ShapeAnchor = "inline" | "floating";

export interface ShapeGeometry {
  /** 左上角与尺寸，单位 px（与编辑器 CSS 一致），写回时换算 EMU。 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 旋转角度（度，0–360）。 */
  rotation?: number;
}

export interface ShapeStyle {
  fillColor?: string;
  strokeColor?: string;
  strokeWidthPx?: number;
  /** 文本内容（形状内文字）；空串表示无文字。 */
  text?: string;
  textColor?: string;
  textSizePt?: number;
  textAlign?: "left" | "center" | "right";
}

export interface ShapeModel {
  preset: ShapePreset;
  anchor: ShapeAnchor;
  geometry: ShapeGeometry;
  style: ShapeStyle;
  /** 稳定 id：会话内唯一，写回时用于定位（docxprId 或自建 id）。 */
  shapeId: string;
}

const EMU_PER_PX = 9525;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-306
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PixelsValue | out=EmuValue | does_not=own_decision
 */
export function pxToEmu(px: number): number {
  return Math.round(px * EMU_PER_PX);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-307
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuValue | out=PixelsValue | does_not=own_decision
 */
export function emuToPx(emu: number): number {
  return emu / EMU_PER_PX;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** 校验并归一化颜色；非法值返回 undefined（不抛错，交给调用方决定回退）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-308
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawColorValue | out=NormalizedColorOrUndefined | does_not=own_decision
 */
export function normalizeShapeColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!HEX.test(trimmed)) return undefined;
  return trimmed.toUpperCase();
}

export interface ShapeValidation {
  ok: boolean;
  errors: string[];
}

/** 结构校验：尺寸必须为正、角度在 0–360、颜色合法。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-309
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ShapeModel | out=ShapeValidation | does_not=own_decision
 */
export function validateShape(model: ShapeModel): ShapeValidation {
  const errors: string[] = [];
  if (!SHAPE_PRESETS.includes(model.preset)) errors.push(`未知形状：${model.preset}`);
  const { width, height } = model.geometry;
  if (!Number.isFinite(width) || width <= 0) errors.push("宽度必须为正数");
  if (!Number.isFinite(height) || height <= 0) errors.push("高度必须为正数");
  if (model.geometry.rotation !== undefined
    && (model.geometry.rotation < 0 || model.geometry.rotation >= 360)) {
    errors.push("旋转角度必须在 0–360 之间");
  }
  for (const key of ["fillColor", "strokeColor"] as const) {
    const value = model.style[key];
    if (value && !normalizeShapeColor(value)) errors.push(`${key} 不是合法颜色`);
  }
  if (model.anchor === "floating" && model.preset === "line") {
    errors.push("直线暂不支持浮动锚定");
  }
  return { ok: errors.length === 0, errors };
}

/** 默认样式：浅色填充 + 深色描边，便于在文档中辨识。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-310
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ShapePreset | out=ShapeStyle | does_not=own_decision
 */
export function defaultShapeStyle(preset: ShapePreset): ShapeStyle {
  if (preset === "line" || preset === "arrow") {
    return { strokeColor: "#111827", strokeWidthPx: 2 };
  }
  return {
    fillColor: "#E0F2FE",
    strokeColor: "#0369A1",
    strokeWidthPx: 1,
    text: "",
    textColor: "#0F172A",
    textSizePt: 11,
    textAlign: "center",
  };
}

/** 新建形状：默认行内锚定、居中尺寸。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-311
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ShapePresetAndGeometry | out=ShapeModel | does_not=own_decision
 */
export function createShape(
  preset: ShapePreset,
  shapeId: string,
  geometry: Partial<ShapeGeometry> = {},
): ShapeModel {
  return {
    preset,
    anchor: "inline",
    shapeId,
    geometry: {
      x: geometry.x ?? 0,
      y: geometry.y ?? 0,
      width: geometry.width ?? 160,
      height: geometry.height ?? 90,
      ...(geometry.rotation === undefined ? {} : { rotation: geometry.rotation }),
    },
    style: defaultShapeStyle(preset),
  };
}
