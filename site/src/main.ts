/**
 * WEB / M1–M2 · 站点入口
 *
 * 三个交互岛各自挂载；其余幕保持静态。无路由、无框架、无 hydration。
 */

import { mountChrome } from "./chrome";
import { mountHero } from "./islands/hero";
import { mountInline } from "./islands/inline";
import { mountLedger } from "./islands/ledger";
import { mountRelease } from "./release";

const ISLANDS: ReadonlyArray<[selector: string, mount: (root: HTMLElement) => void]> = [
  ['[data-island="hero"]', mountHero],
  ['[data-island="ledger"]', mountLedger],
  ['[data-island="inline"]', mountInline],
];

function boot(): void {
  mountChrome();
  mountRelease();
  for (const [selector, mount] of ISLANDS) {
    const root = document.querySelector<HTMLElement>(selector);
    if (root) mount(root);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
