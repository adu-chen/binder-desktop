import { useEffect, useMemo, useRef, useState } from "react";
import { useWsStore } from "../../store/wsStore";
import { readBookManifest, saveBookManifest, type BookManifest } from "../../services/wsServiceBook";
import { exportBook } from "../../services/prvService";

const CHAPTER_RE = /\.(md|markdown|txt|docx)$/i;
const COVER_RE = /\.(png|jpe?g)$/i;

const EMPTY_MANIFEST: BookManifest = {
  schemaVersion: 1,
  title: "",
  author: "",
  language: "zh",
  cover: null,
  chapters: [],
};

/**
 * @GOV
 * codes:    BR-WS-DATA-005-RB-WS-WS-FS-027
 * type:     RB
 * chain:    WS-FS
 * rules:    BR-WS-DATA-005
 * boundary: in=WorkspaceDocsAndSavedManifest | out=PersistedChapterOrderAndExportRequest | does_not=write_disk_directly
 */
/**
 * 导出电子书（EPUB）编排弹窗（PRV-EPUB-BOOK-01 · BR-WS-DATA-005 / BR-PRV-DATA-005）。
 * 章节顺序与元数据自动持久化到 `.binder/book.json`；导出走 `prv.export_book`（后端原子落盘）。
 */
export function BookExportDialog({
  onClose,
  onExported,
}: {
  onClose: () => void;
  onExported: (relPath: string, chapters: number) => void;
}) {
  const { docs } = useWsStore();
  const [manifest, setManifest] = useState<BookManifest>(EMPTY_MANIFEST);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<string | null>("读取清单…");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overwritePrompt, setOverwritePrompt] = useState(false);
  const savedRef = useRef("");
  const timerRef = useRef<number | null>(null);

  const chapterDocs = useMemo(
    () => docs.filter((doc) => !doc.isDir && CHAPTER_RE.test(doc.relPath)).map((doc) => doc.relPath),
    [docs],
  );
  const coverDocs = useMemo(
    () => docs.filter((doc) => !doc.isDir && COVER_RE.test(doc.relPath)).map((doc) => doc.relPath),
    [docs],
  );

  useEffect(() => {
    let alive = true;
    readBookManifest()
      .then((saved) => {
        if (!alive) return;
        setManifest(saved ?? { ...EMPTY_MANIFEST, title: "我的书" });
        setStatus(saved ? "已载入清单" : "新清单（至少选择 1 章后自动保存）");
        savedRef.current = JSON.stringify(saved ?? null);
        setLoaded(true);
      })
      .catch((cause: { message?: string }) => {
        if (!alive) return;
        setStatus(null);
        setError(`读取书籍清单失败：${cause?.message ?? String(cause)}`);
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // 自动持久化：合法清单（书名 + 至少 1 章）变更后 500ms 写入，避免每个按键都落盘。
  useEffect(() => {
    if (!loaded) return;
    const payload = JSON.stringify(manifest);
    if (payload === savedRef.current) return;
    const valid = manifest.title.trim().length > 0 && manifest.chapters.length > 0;
    if (!valid) {
      setStatus("尚未保存：需要书名与至少 1 个章节");
      return;
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setStatus("保存清单…");
      void saveBookManifest(manifest)
        .then(() => {
          savedRef.current = payload;
          setStatus("清单已保存");
          setError(null);
        })
        .catch((cause: { message?: string }) => {
          setStatus(null);
          setError(`清单保存失败：${cause?.message ?? String(cause)}`);
        });
    }, 500);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [loaded, manifest]);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const addChapter = (relPath: string) => {
    setManifest((prev) => prev.chapters.includes(relPath)
      ? prev
      : { ...prev, chapters: [...prev.chapters, relPath] });
  };
  const removeChapter = (relPath: string) => {
    setManifest((prev) => ({ ...prev, chapters: prev.chapters.filter((item) => item !== relPath) }));
  };
  const moveChapter = (index: number, delta: -1 | 1) => {
    setManifest((prev) => {
      const next = [...prev.chapters];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, chapters: next };
    });
  };

  const runExport = async (allowOverwrite: boolean) => {
    if (exporting) return;
    setError(null);
    setOverwritePrompt(false);
    setExporting(true);
    try {
      const result = await exportBook({
        title: manifest.title,
        author: manifest.author,
        language: manifest.language,
        cover: manifest.cover,
        chapters: manifest.chapters,
        overwrite: allowOverwrite,
      });
      onExported(result.rel_path, result.chapters);
    } catch (cause) {
      const err = cause as { code?: string; message?: string };
      if (err?.code === "PRV_BOOK_EXISTS") {
        setOverwritePrompt(true);
      } else {
        setError(`导出失败：${err?.message ?? String(cause)}`);
      }
    } finally {
      setExporting(false);
    }
  };

  const canExport = manifest.title.trim().length > 0 && manifest.chapters.length > 0 && !exporting;

  return (
    <div className="book-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="book-dialog" role="dialog" aria-modal="true" aria-label="导出电子书（EPUB）">
        <header className="book-dialog-hd">
          <strong>导出电子书（EPUB）</strong>
          <button type="button" className="book-dialog-close" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="book-dialog-meta">
          <label>书名<input value={manifest.title} onChange={(event) => setManifest({ ...manifest, title: event.target.value })} placeholder="书名" /></label>
          <label>作者<input value={manifest.author} onChange={(event) => setManifest({ ...manifest, author: event.target.value })} placeholder="可选" /></label>
          <label>语言<input value={manifest.language} onChange={(event) => setManifest({ ...manifest, language: event.target.value })} placeholder="zh" /></label>
          <label>封面
            <select value={manifest.cover ?? ""} onChange={(event) => setManifest({ ...manifest, cover: event.target.value || null })}>
              <option value="">无封面</option>
              {coverDocs.map((path) => <option key={path} value={path}>{path}</option>)}
              {manifest.cover && !coverDocs.includes(manifest.cover) && <option value={manifest.cover}>{manifest.cover}</option>}
            </select>
          </label>
        </div>

        <div className="book-dialog-body">
          <section className="book-dialog-col" aria-label="可打包文档">
            <h4>工作区文档</h4>
            <ul>
              {chapterDocs.length === 0 && <li className="muted">没有可打包的 .md/.txt/.docx 文档</li>}
              {chapterDocs.map((path) => {
                const selected = manifest.chapters.includes(path);
                return (
                  <li key={path}>
                    <span className="book-doc-path" title={path}>{path}</span>
                    <button type="button" disabled={selected} onClick={() => addChapter(path)}>{selected ? "已加入" : "加入"}</button>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="book-dialog-col" aria-label="章节顺序">
            <h4>章节顺序（{manifest.chapters.length}）</h4>
            <ol>
              {manifest.chapters.length === 0 && <li className="muted">尚未选择章节</li>}
              {manifest.chapters.map((path, index) => (
                <li key={path}>
                  <span className="book-doc-path" title={path}>{path}</span>
                  <span className="book-order-actions">
                    <button type="button" aria-label={`上移 ${path}`} disabled={index === 0} onClick={() => moveChapter(index, -1)}>↑</button>
                    <button type="button" aria-label={`下移 ${path}`} disabled={index === manifest.chapters.length - 1} onClick={() => moveChapter(index, 1)}>↓</button>
                    <button type="button" aria-label={`移除 ${path}`} onClick={() => removeChapter(path)}>×</button>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <footer className="book-dialog-ft">
          <span className="book-dialog-status" role="status">{status}</span>
          {error && <span className="book-dialog-error" role="alert">{error}</span>}
          {overwritePrompt && (
            <span className="book-dialog-conflict" role="alertdialog" aria-label="覆盖确认">
              目标 .epub 已存在，确认覆盖？
              <button type="button" onClick={() => void runExport(true)}>覆盖导出</button>
              <button type="button" onClick={() => setOverwritePrompt(false)}>取消</button>
            </span>
          )}
          <button type="button" className="book-dialog-primary" disabled={!canExport} onClick={() => void runExport(false)}>
            {exporting ? "导出中…" : "导出 EPUB"}
          </button>
        </footer>
      </div>
    </div>
  );
}
