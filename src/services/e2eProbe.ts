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

type ProbeHost = typeof globalThis & {
  __BINDER_E2E_PROBE__?: E2eHarnessProbe;
  __BINDER_E2E_PROBE_UNINSTALL__?: () => void;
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

/**
 * 安装 E2E 测试探针（仅在 VITE_E2E_HARNESS=1 时由 main.tsx 动态加载）。
 * 捕获 securitypolicyviolation、error 与 unhandledrejection，挂载于 window.__BINDER_E2E_PROBE__。
 */
export function installE2eHarnessProbe(host: ProbeHost = globalThis as ProbeHost): E2eHarnessProbe {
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

  host.__BINDER_E2E_PROBE__ = probe;
  host.__BINDER_E2E_PROBE_UNINSTALL__ = () => {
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
