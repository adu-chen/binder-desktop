/** A bounded wait for the resources that actually participate in measured layout. */
/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-034
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=visibleDocumentRootAndCancellationSignal | out=boundedResourceReadinessOrFailure | does_not=write_logical_state
 */
export async function awaitLayoutResources(
  root: HTMLElement,
  signal: AbortSignal,
  timeoutMs = 15000,
): Promise<void> {
  const cleanups: Array<() => void> = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (message: string) => reject(new Error(message));
      const timer = window.setTimeout(
        () => fail("DOC_LAYOUT_RESOURCES_TIMEOUT: 字体或图片加载超时，请重试"),
        timeoutMs,
      );
      cleanups.push(() => window.clearTimeout(timer));
      const abort = () => fail("DOC_LAYOUT_CANCELLED");
      signal.addEventListener("abort", abort, { once: true });
      cleanups.push(() => signal.removeEventListener("abort", abort));
      if (signal.aborted) {
        abort();
        return;
      }
      const images = Array.from(root.querySelectorAll("img")).map(
        (img) =>
          new Promise<void>((done, failed) => {
            if (img.complete) {
              if (img.naturalWidth > 0 || !img.getAttribute("src")) done();
              else
                failed(new Error("DOC_LAYOUT_IMAGE_FAILED: 文档图片加载失败"));
              return;
            }
            const loaded = () => done();
            const errored = () =>
              failed(new Error("DOC_LAYOUT_IMAGE_FAILED: 文档图片加载失败"));
            img.addEventListener("load", loaded, { once: true });
            img.addEventListener("error", errored, { once: true });
            cleanups.push(() => {
              img.removeEventListener("load", loaded);
              img.removeEventListener("error", errored);
            });
          }),
      );
      void Promise.all([
        document.fonts?.ready ?? Promise.resolve(),
        ...images,
      ]).then(() => resolve(), reject);
    });
  } finally {
    cleanups.forEach((cleanup) => cleanup());
  }
}
