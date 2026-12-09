import { createContext, useContext } from "react";
import type { SheetRibbonProps, SheetRibbonTab } from "./types";

/**
 * ED-XLSX-WP2-5 · Ribbon 页签 Context：shell 持有全部 props / 内部状态 / 派生值，
 * 9 个页签组件只按需取用，彻底消除「103 props 逐层透传」与死 props。
 */
export interface SheetRibbonContextValue extends SheetRibbonProps {
  fontList: readonly string[];
  borderStyle: string;
  borderColor: string;
  setBorderStyle: (next: string) => void;
  setBorderColor: (next: string) => void;
  hasFreeze: boolean;
  curFont: string;
  curSize: number;
  displayFonts: string[];
  curNumFmtLabel: string;
  stepFontSize: (dir: 1 | -1) => void;
  pinned: boolean;
  setRibbonOpen: (open: boolean) => void;
  setActiveTab: (tab: SheetRibbonTab) => void;
  toggleRibbonPin: () => void;
}

const SheetRibbonContext = createContext<SheetRibbonContextValue | null>(null);

export const SheetRibbonProvider = SheetRibbonContext.Provider;

/**
 * @GOV
 * codes:    BR-ED-DATA-007-RB-ED-ED-EDIT-407
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=NoInput | out=SheetRibbonContextValue | does_not=own_db_truth
 */
export function useSheetRibbonContext(): SheetRibbonContextValue {
  const value = useContext(SheetRibbonContext);
  if (!value) {
    throw new Error("useSheetRibbonContext 必须在 SheetRibbonProvider 内使用");
  }
  return value;
}
