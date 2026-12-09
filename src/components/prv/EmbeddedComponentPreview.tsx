import { useEffect, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { moveObject, type ObjectMoveDirection } from "../../services/edObjectCommands";
import { useEdStore } from "../../store/edStore";
import { closeEmbeddedComponent, openEmbeddedComponent } from "../../services/prvService";

type Preview = { id: string; url: string } | { error: string } | null;

function displayReference(reference: string): string {
  try {
    return decodeURIComponent(reference);
  } catch {
    return reference;
  }
}

/**
 * 安全边界（与 HtmlCanvasEditor 同口径）：当前预览不消费 iframe 的 postMessage，因此没有消息入口；
 * 若未来新增消息通道，必须校验 `event.source === iframeRef.current?.contentWindow`，只接受 data-only
 * 消息并禁止把消息内容当命令执行。不要在缺少生产者协议时先加空监听（死代码/假接线）。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-003-RB-PRV-PRV-VIEW-100
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-003
 * boundary: in=EmbeddedComponentNodeViewProps | out=EmbeddedComponentPreviewSurface | does_not=own_decision
 */
export function EmbeddedComponentPreview({ node, editor, getPos, selected }: NodeViewProps) {
  const { openPath, editFormat, sourceView } = useEdStore();
  const { reference, title } = node.attrs;
  const [authorized, setAuthorized] = useState<{ documentPath: string; reference: string }>();
  const scripts = authorized?.documentPath === openPath && authorized?.reference === reference;
  const [preview, setPreview] = useState<Preview>(null);

  useEffect(() => {
    setPreview(null);
    if (!openPath || editFormat !== "markdown" || sourceView) return;

    let disposed = false;
    let sessionId: string | undefined;
    const release = (id: string) => {
      void closeEmbeddedComponent(id).catch(error => console.warn("组件预览会话关闭失败", error));
    };

    void openEmbeddedComponent(openPath, reference, scripts).then(session => {
      if (disposed) {
        release(session.id);
        return;
      }
      sessionId = session.id;
      setPreview(session);
    }).catch(error => {
      if (!disposed) setPreview({ error: error?.message ?? String(error) });
    });
    return () => {
      disposed = true;
      if (sessionId) release(sessionId);
    };
  }, [openPath, editFormat, sourceView, reference, scripts]);

  function selectBlock() {
    const position = getPos();
    if (typeof position === "number") editor.chain().focus().setNodeSelection(position).run();
  }

  function moveBlock(direction: ObjectMoveDirection) {
    const position = getPos();
    if (typeof position !== "number") return;
    editor.commands.command(({ tr }) => moveObject(tr, position, direction));
  }

  return (
    <NodeViewWrapper contentEditable={false} data-selected={selected || undefined} className="ed-embedded-component">
      <style>{`@media print { .ed-embedded-component .ed-component-interactive { display: none !important; } }`}</style>
      <div style={{ border: "1px solid var(--rule-strong, currentColor)", borderRadius: 6, padding: 10, marginBlock: 8 }}>
        <strong>{title}</strong>
        <span style={{ marginInlineStart: 8, overflowWrap: "anywhere" }}>{displayReference(reference)}</span>
        <div className="ed-component-interactive">
          <button type="button" data-drag-handle aria-pressed={selected} onClick={selectBlock}>选中组件</button>
          <button type="button" onClick={() => moveBlock(-1)}>上移</button>
          <button type="button" onClick={() => moveBlock(1)}>下移</button>
          <button type="button" disabled={!openPath || editFormat !== "markdown"} onClick={() => {
            if (scripts) setAuthorized(undefined);
            else if (openPath) setAuthorized({ documentPath: openPath, reference });
          }}>{scripts ? "停用脚本" : "启用脚本"}</button>
          {preview && "url" in preview ? (
            <iframe key={preview.id} title={title} src={preview.url}
              sandbox={scripts ? "allow-scripts" : ""} referrerPolicy="no-referrer"
              style={{ display: "block", width: "100%", height: 320, border: 0 }}
            />
          ) : (
            <div role="status">{preview?.error ?? "正在加载组件…"}</div>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}
