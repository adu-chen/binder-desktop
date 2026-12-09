import type { EmbeddedFont } from "../docxEngine/types";

let fontDocumentId = 0;
const leases = new WeakMap<FontFace, number>();
/**
 * @GOV
 * codes: BR-PRV-DATA-002-IO-PRV-PRV-VIEW-032
 * type: IO
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-002
 * boundary: in=embeddedDocxFontBytes | out=documentScopedLoadedFontFacesOrExplicitFailure | does_not=inject_global_source_font_names_or_write_files
 */
export async function loadEmbeddedFonts(
  fonts: EmbeddedFont[] | undefined,
): Promise<{ faces: FontFace[]; aliases: Map<string, string> }> {
  const aliases = new Map<string, string>(),
    faces: FontFace[] = [];
  if (!fonts?.length || typeof document === "undefined")
    return { faces, aliases };
  if (typeof FontFace === "undefined")
    throw new Error(
      "PRV_DOCX_EMBEDDED_FONT_FAILED: 当前环境无法加载文档内嵌字体",
    );
  const id = ++fontDocumentId;
  for (const font of fonts) {
    const family = font.family.toLowerCase();
    if (!aliases.has(family))
      aliases.set(family, `BinderDocxFont_${id}_${aliases.size}`);
    const bytes = new Uint8Array(font.data.byteLength);
    bytes.set(font.data);
    const face = new FontFace(aliases.get(family)!, bytes.buffer, {
      weight: font.bold ? "700" : "400",
      style: font.italic ? "italic" : "normal",
    });
    try {
      await face.load();
    } catch (error) {
      throw new Error(
        `PRV_DOCX_EMBEDDED_FONT_FAILED: ${font.family}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    faces.push(face);
  }
  return { faces, aliases };
}
/** Active views lease faces; cached documents retain only their own loaded resources. */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-001
 * type:     EFFECT
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=LoadedFontFaces | out=FontRetentionLease | effect=dom | does_not=injectGlobalSourceFontNamesOrWriteFiles
 */
export function retainEmbeddedFonts(faces: FontFace[]): () => void {
  for (const face of faces) {
    const count = leases.get(face) ?? 0;
    if (!count) document.fonts.add(face);
    leases.set(face, count + 1);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const face of faces) {
      const count = (leases.get(face) ?? 1) - 1;
      if (count <= 0) {
        document.fonts.delete(face);
        leases.delete(face);
      } else leases.set(face, count);
    }
  };
}
