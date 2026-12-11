export interface E2eCspViolationRecord {
  violatedDirective: string;
  effectiveDirective: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
  timestamp: number;
}

export interface E2eErrorRecord {
  message: string;
  filename: string;
  lineno: number;
  colno: number;
  timestamp: number;
}

export interface E2eRejectionRecord {
  reason: string;
  timestamp: number;
}

export interface E2eHarnessProbe {
  installed: true;
  cspViolations: E2eCspViolationRecord[];
  errors: E2eErrorRecord[];
  rejections: E2eRejectionRecord[];
  clear: () => void;
}

export interface E2eCommandEnvelope {
  id: string;
  op: string;
  args?: Record<string, unknown>;
}

export interface E2eCommandError {
  code: string;
  message: string;
}

export interface E2eCommandResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: E2eCommandError;
}

export interface E2eBridgeDeps {
  listen: (
    event: string,
    handler: (event: { payload: E2eCommandEnvelope }) => void | Promise<void>,
  ) => Promise<() => void>;
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

type ProbeHost = typeof globalThis & {
  __BINDER_E2E_PROBE__?: E2eHarnessProbe;
  __BINDER_E2E_PROBE_UNINSTALL__?: () => void;
  __BINDER_E2E_DIALOG_QUEUE__?: string[];
  __TAURI_INTERNALS__?: unknown;
};

function formatReason(reason: unknown): string {
  if (reason instanceof Error) return reason.stack || reason.message;
  if (typeof reason === "string") return reason;
  try {
    return JSON.stringify(reason);
  } catch {
    return String(reason);
  }
}

function isElementVisible(el: Element): boolean {
  const htmlEl = el as HTMLElement;
  if (typeof htmlEl.hidden === "boolean" && htmlEl.hidden) return false;
  if (typeof globalThis.getComputedStyle === "function") {
    const style = globalThis.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
  }
  return true;
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "value");
  if (desc?.set) {
    desc.set.call(el, value);
  } else {
    el.value = value;
  }
}

function firstVisibleMatch(doc: Document, selector: string): Element | null {
  const nodes = Array.from(doc.querySelectorAll(selector));
  return nodes.find((node) => isElementVisible(node)) ?? nodes[0] ?? null;
}

function resolveCommandTarget(doc: Document, args: Record<string, unknown>): Element | null {
  const selector = typeof args.selector === "string" ? args.selector : "";
  if (selector) {
    const selected = firstVisibleMatch(doc, selector);
    if (selected) return selected;
  }
  const active = doc.activeElement;
  if (active && active !== doc.body) return active;
  return doc.body ?? null;
}

function focusCommandTarget(target: Element | null): void {
  if (target && typeof (target as HTMLElement).focus === "function") {
    (target as HTMLElement).focus();
  }
}

function commandModifiers(args: Record<string, unknown>): Set<string> {
  return new Set(
    (Array.isArray(args.modifiers) ? args.modifiers : [])
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.toLowerCase()),
  );
}

function eventCodeForKey(key: string): string {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  if (key === "Enter") return "Enter";
  if (key === "Escape") return "Escape";
  if (key === "Tab") return "Tab";
  if (key === "Backspace") return "Backspace";
  return "";
}

function commandValue(target: Element): string {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return target.value;
  return (target.textContent ?? "").slice(0, 500);
}

async function executeE2eCommand(
  op: string,
  args: Record<string, unknown>,
  host: ProbeHost,
  probe: E2eHarnessProbe,
): Promise<unknown> {
  const doc = (host as unknown as { document?: Document }).document;

  switch (op) {
    case "ping": {
      const loc = (host as unknown as { location?: Location }).location;
      return {
        pong: true,
        url: loc?.href ?? "",
        title: doc?.title ?? "",
      };
    }

    case "getProbe": {
      return {
        cspViolations: [...probe.cspViolations],
        errors: [...probe.errors],
        rejections: [...probe.rejections],
      };
    }

    case "clearProbe": {
      probe.clear();
      return { cleared: true };
    }

    case "pushDialogPath": {
      const targetPath = typeof args.path === "string" ? args.path.trim() : "";
      if (!targetPath) {
        throw Object.assign(new Error("pushDialogPath requires non-empty args.path"), {
          code: "E2E_INVALID_ARGS",
        });
      }
      if (!Array.isArray(host.__BINDER_E2E_DIALOG_QUEUE__)) {
        host.__BINDER_E2E_DIALOG_QUEUE__ = [];
      }
      host.__BINDER_E2E_DIALOG_QUEUE__.push(targetPath);
      return { queueLength: host.__BINDER_E2E_DIALOG_QUEUE__.length };
    }

    case "query": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const selector = typeof args.selector === "string" ? args.selector : "";
      if (!selector) {
        throw Object.assign(new Error("query requires args.selector"), { code: "E2E_INVALID_ARGS" });
      }
      const nodes = Array.from(doc.querySelectorAll(selector));
      return {
        count: nodes.length,
        elements: nodes.slice(0, 50).map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent ?? "").trim().slice(0, 200),
          visible: isElementVisible(el),
          disabled: Boolean((el as HTMLButtonElement).disabled),
          checked: Boolean((el as HTMLInputElement).checked),
          ariaChecked: el.getAttribute("aria-checked"),
          testId: el.getAttribute("data-testid") ?? el.getAttribute("data-ui-target") ?? null,
          className: typeof el.className === "string" ? el.className : "",
        })),
      };
    }

    case "click": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const selector = typeof args.selector === "string" ? args.selector : "";
      const index = typeof args.index === "number" && args.index >= 0 ? Math.floor(args.index) : 0;
      if (!selector) {
        throw Object.assign(new Error("click requires args.selector"), { code: "E2E_INVALID_ARGS" });
      }
      const allNodes = Array.from(doc.querySelectorAll(selector));
      const visibleNodes = allNodes.filter((node) => isElementVisible(node));
      const nodes = args.includeHidden === true || visibleNodes.length === 0 ? allNodes : visibleNodes;
      const target = nodes[index] as HTMLElement | undefined;
      if (!target) {
        throw Object.assign(new Error(`selector not found: ${selector} [${index}]`), {
          code: "E2E_SELECTOR_NOT_FOUND",
        });
      }
      target.click();
      return {
        clicked: true,
        tag: target.tagName.toLowerCase(),
        text: (target.textContent ?? "").trim().slice(0, 200),
      };
    }

    case "type": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const selector = typeof args.selector === "string" ? args.selector : "";
      const text = typeof args.text === "string" ? args.text : "";
      const clear = args.clear !== false;
      if (!selector) {
        throw Object.assign(new Error("type requires args.selector"), { code: "E2E_INVALID_ARGS" });
      }
      const target = firstVisibleMatch(doc, selector) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLElement
        | null;
      if (!target) {
        throw Object.assign(new Error(`selector not found: ${selector}`), {
          code: "E2E_SELECTOR_NOT_FOUND",
        });
      }
      if (typeof target.focus === "function") {
        target.focus();
      }
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        const nextVal = clear ? text : `${target.value}${text}`;
        setNativeInputValue(target, nextVal);
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
        return { typed: true, value: target.value };
      }
      if (target.isContentEditable) {
        target.textContent = clear ? text : `${target.textContent ?? ""}${text}`;
        target.dispatchEvent(new Event("input", { bubbles: true }));
        return { typed: true, value: target.textContent };
      }
      throw Object.assign(new Error(`element is not typeable: ${selector}`), {
        code: "E2E_NOT_TYPEABLE",
      });
    }

    case "insertText": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const text = typeof args.text === "string" ? args.text : "";
      if (!text) {
        throw Object.assign(new Error("insertText requires non-empty args.text"), {
          code: "E2E_INVALID_ARGS",
        });
      }
      const target = resolveCommandTarget(doc, args);
      if (!target) {
        throw Object.assign(new Error("insertText could not resolve a target"), {
          code: "E2E_TARGET_NOT_FOUND",
        });
      }
      focusCommandTarget(target);

      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        const clear = args.clear === true;
        const next = clear ? text : `${target.value}${text}`;
        setNativeInputValue(target, next);
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
        return { inserted: true, method: "native-input", value: target.value };
      }

      try {
        const execCommand = (doc as Document & {
          execCommand?: (commandId: string, showUI?: boolean, value?: string) => boolean;
        }).execCommand;
        if (typeof execCommand === "function") {
          const inserted = execCommand.call(doc, "insertText", false, text);
          if (inserted) {
            return {
              inserted: true,
              method: "execCommand",
              valueLength: text.length,
              value: commandValue(target),
            };
          }
        }
      } catch {
        /* fall through to the contenteditable fallback */
      }

      const contentEditable = target as HTMLElement;
      if (contentEditable.isContentEditable) {
        const clear = args.clear === true;
        const next = clear ? text : `${contentEditable.textContent ?? ""}${text}`;
        contentEditable.textContent = next;
        contentEditable.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }),
        );
        return {
          inserted: true,
          method: "contenteditable-fallback",
          valueLength: text.length,
          value: commandValue(target),
        };
      }

      throw Object.assign(new Error(`element is not text-editable: ${target.tagName.toLowerCase()}`), {
        code: "E2E_NOT_TYPEABLE",
      });
    }

    case "key": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const key = typeof args.key === "string" ? args.key : "";
      if (!key) {
        throw Object.assign(new Error("key requires non-empty args.key"), {
          code: "E2E_INVALID_ARGS",
        });
      }
      const target = resolveCommandTarget(doc, args) ?? doc.body;
      focusCommandTarget(target);
      const modifiers = commandModifiers(args);
      const init: KeyboardEventInit = {
        key,
        bubbles: true,
        cancelable: true,
        composed: true,
        metaKey: modifiers.has("meta") || modifiers.has("metaKey".toLowerCase()),
        ctrlKey: modifiers.has("ctrl") || modifiers.has("control"),
        altKey: modifiers.has("alt") || modifiers.has("option"),
        shiftKey: modifiers.has("shift"),
      };
      const code = typeof args.code === "string" && args.code ? args.code : eventCodeForKey(key);
      if (code) init.code = code;
      const dispatchTarget = args.global === true
        ? (doc.defaultView ?? doc)
        : target;
      const down = new KeyboardEvent("keydown", init);
      const notPrevented = dispatchTarget.dispatchEvent(down);
      dispatchTarget.dispatchEvent(new KeyboardEvent("keyup", init));
      return {
        dispatched: true,
        defaultPrevented: !notPrevented,
        key,
        code: code || null,
        modifiers: [...modifiers],
        target: args.global === true ? "window" : target.tagName.toLowerCase(),
      };
    }

    case "setChecked": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const selector = typeof args.selector === "string" ? args.selector : "";
      if (!selector) {
        throw Object.assign(new Error("setChecked requires args.selector"), { code: "E2E_INVALID_ARGS" });
      }
      const target = firstVisibleMatch(doc, selector);
      if (!(target instanceof HTMLInputElement)) {
        throw Object.assign(new Error(`setChecked requires an input: ${selector}`), {
          code: "E2E_NOT_CHECKABLE",
        });
      }
      const checked = args.checked === true;
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked");
      if (descriptor?.set) descriptor.set.call(target, checked);
      else target.checked = checked;
      target.dispatchEvent(new Event("input", { bubbles: true }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
      return { checked: target.checked, selector };
    }

    case "waitForSelector": {
      if (!doc) {
        throw Object.assign(new Error("document unavailable"), { code: "E2E_NO_DOCUMENT" });
      }
      const selector = typeof args.selector === "string" ? args.selector : "";
      const timeoutMs =
        typeof args.timeoutMs === "number"
          ? Math.max(50, Math.min(25_000, args.timeoutMs))
          : 5_000;
      const requireVisible = args.visible !== false;
      if (!selector) {
        throw Object.assign(new Error("waitForSelector requires args.selector"), {
          code: "E2E_INVALID_ARGS",
        });
      }
      const started = Date.now();
      while (Date.now() - started <= timeoutMs) {
        const el = doc.querySelector(selector);
        if (el && (!requireVisible || isElementVisible(el))) {
          return {
            found: true,
            elapsedMs: Date.now() - started,
            tag: el.tagName.toLowerCase(),
          };
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      throw Object.assign(
        new Error(`waitForSelector timed out after ${timeoutMs}ms: ${selector}`),
        { code: "E2E_SELECTOR_TIMEOUT" },
      );
    }

    default:
      throw Object.assign(new Error(`unsupported e2e command op: ${op}`), {
        code: "E2E_UNSUPPORTED_OP",
      });
  }
}

async function wireTauriE2eBridge(
  host: ProbeHost,
  probe: E2eHarnessProbe,
  deps?: E2eBridgeDeps,
): Promise<(() => void) | null> {
  let bridgeDeps = deps;
  if (!bridgeDeps) {
    if (!host.__TAURI_INTERNALS__) {
      return null;
    }
    const [{ invoke }, { listen }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    bridgeDeps = {
      invoke: (cmd, args) => invoke(cmd, args),
      listen: (event, handler) => listen<E2eCommandEnvelope>(event, handler),
    };
  }

  const unlisten = await bridgeDeps.listen("e2e:command", async (event) => {
    const payload = event.payload;
    const id = payload?.id ?? "";
    try {
      const result = await executeE2eCommand(
        payload?.op ?? "",
        payload?.args ?? {},
        host,
        probe,
      );
      await bridgeDeps!.invoke("e2e_bridge_response", {
        response: { id, ok: true, result } satisfies E2eCommandResponse,
      });
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err && typeof err.code === "string"
          ? err.code
          : "E2E_EXEC_FAILED";
      const message = err instanceof Error ? err.message : String(err);
      await bridgeDeps!.invoke("e2e_bridge_response", {
        response: {
          id,
          ok: false,
          error: { code, message },
        } satisfies E2eCommandResponse,
      });
    }
  });

  await bridgeDeps.invoke("e2e_bridge_ready");
  return unlisten;
}

/**
 * 安装 E2E 测试探针（仅在 VITE_E2E_HARNESS=1 时由 main.tsx 动态加载）。
 * 捕获 securitypolicyviolation、error 与 unhandledrejection，挂载于 window.__BINDER_E2E_PROBE__，
 * 并在 Tauri 环境下挂载 e2e:command 本地控制桥监听。
 */
export function installE2eHarnessProbe(
  host: ProbeHost = globalThis as ProbeHost,
  bridgeDeps?: E2eBridgeDeps,
): E2eHarnessProbe {
  if (host.__BINDER_E2E_PROBE__?.installed) {
    return host.__BINDER_E2E_PROBE__;
  }

  const probe: E2eHarnessProbe = {
    installed: true,
    cspViolations: [],
    errors: [],
    rejections: [],
    clear() {
      probe.cspViolations.length = 0;
      probe.errors.length = 0;
      probe.rejections.length = 0;
    },
  };

  const onCsp = (event: Event) => {
    const e = event as SecurityPolicyViolationEvent;
    probe.cspViolations.push({
      violatedDirective: e.violatedDirective ?? "",
      effectiveDirective: e.effectiveDirective ?? "",
      blockedURI: e.blockedURI ?? "",
      sourceFile: e.sourceFile ?? "",
      lineNumber: Number(e.lineNumber ?? 0),
      timestamp: Date.now(),
    });
  };

  const onError = (event: Event) => {
    const e = event as ErrorEvent;
    probe.errors.push({
      message: e.message || formatReason(e.error),
      filename: e.filename ?? "",
      lineno: Number(e.lineno ?? 0),
      colno: Number(e.colno ?? 0),
      timestamp: Date.now(),
    });
  };

  const onRejection = (event: Event) => {
    const e = event as PromiseRejectionEvent;
    probe.rejections.push({
      reason: formatReason(e.reason),
      timestamp: Date.now(),
    });
  };

  const add = typeof host.addEventListener === "function" ? host.addEventListener.bind(host) : null;
  const remove = typeof host.removeEventListener === "function" ? host.removeEventListener.bind(host) : null;

  if (add) {
    add("securitypolicyviolation", onCsp);
    add("error", onError);
    add("unhandledrejection", onRejection);
  }

  let unlistenBridge: (() => void) | null = null;
  let uninstalled = false;
  void wireTauriE2eBridge(host, probe, bridgeDeps)
    .then((unlisten) => {
      if (uninstalled) {
        unlisten?.();
      } else {
        unlistenBridge = unlisten;
      }
    })
    .catch(() => {});

  host.__BINDER_E2E_PROBE__ = probe;
  host.__BINDER_E2E_PROBE_UNINSTALL__ = () => {
    uninstalled = true;
    unlistenBridge?.();
    unlistenBridge = null;
    if (remove) {
      remove("securitypolicyviolation", onCsp);
      remove("error", onError);
      remove("unhandledrejection", onRejection);
    }
    delete host.__BINDER_E2E_PROBE__;
    delete host.__BINDER_E2E_PROBE_UNINSTALL__;
  };

  return probe;
}
