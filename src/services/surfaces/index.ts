/**
 * 渲染面宿主注册表（内置宿主）
 *
 * 各格式宿主在此登记自己的 `SurfaceRenderContract`。新增格式（如后续
 * PPTX / XLSX / PDF 的真实分页度量）只需实现契约并在此注册，
 * 具身层 `pageGeometry` / `visualCapture` 无需改动。
 *
 * 注册在模块导入期同步完成（见 surfaceRenderContract 顶部说明）。
 */

import { registerSurfaceRenderContract, type SurfaceRenderContract } from "../surfaceRenderContract";
import { createDocxSurfaceContract } from "./docxSurface";
import { createHtmlCanvasSurfaceContract } from "./htmlCanvasSurface";
import { createDomPageNodesSurfaceContract } from "./domPageNodesSurface";
import { createFlowSliceSurfaceContract } from "./flowSliceSurface";
import { createXlsxSheetSurfaceContract } from "./xlsxSheetSurface";

let registered = false;

/** 幂等注册内置宿主契约。重复调用无副作用。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-039
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=NoInput | out=BuiltinContractsRegistered | effect=memory | does_not=own_db_truth
 */
export function ensureBuiltinSurfaceContracts(): void {
  if (registered) return;
  registered = true;
  const builtins: SurfaceRenderContract[] = [
    createHtmlCanvasSurfaceContract(),
    createXlsxSheetSurfaceContract(),
    createDomPageNodesSurfaceContract(),
    createDocxSurfaceContract(),
    createFlowSliceSurfaceContract(),
  ];
  for (const contract of builtins) registerSurfaceRenderContract(contract);
}

ensureBuiltinSurfaceContracts();

export {
  createDocxSurfaceContract,
  createDomPageNodesSurfaceContract,
  createFlowSliceSurfaceContract,
  createHtmlCanvasSurfaceContract,
  createXlsxSheetSurfaceContract,
};
