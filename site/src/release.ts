/**
 * WEB / M3 · 第五幕发布清单运行时增强
 *
 * 读取 ./release.json，用与构建期相同的 release-model 更新 CTA/清单。
 * 失败时保留构建期静态基线；不显示错误 UI，不阻塞页面。
 */

import { releaseView, type ReleaseView } from "./release-model";

function createDownloadLink(view: ReleaseView): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = "button button-paper";
  link.href = view.href;
  link.download = "";
  link.textContent = view.ctaLabel;
  return link;
}

function createDisabledButton(view: ReleaseView): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button button-paper";
  button.disabled = true;
  button.textContent = view.ctaLabel;
  return button;
}

function renderCta(container: HTMLElement, view: ReleaseView): void {
  const note = document.createElement("p");
  note.className = "release-micro";
  note.textContent = view.note;
  container.replaceChildren(view.published ? createDownloadLink(view) : createDisabledButton(view), note);
}

function renderFields(view: ReleaseView): void {
  for (const [field, value] of Object.entries(view.fields)) {
    const target = document.querySelector<HTMLElement>(`[data-release-field="${field}"]`);
    if (target) target.textContent = value;
  }
}

export function mountRelease(): void {
  const cta = document.querySelector<HTMLElement>("[data-release-cta]");
  if (!cta || cta.dataset.releaseMounted === "true") return;
  cta.dataset.releaseMounted = "true";

  const releaseUrl = new URL("release.json", document.baseURI);
  fetch(releaseUrl, { cache: "no-cache", credentials: "same-origin" })
    .then((response) => {
      if (!response.ok) throw new Error(`release.json ${response.status}`);
      return response.json() as Promise<unknown>;
    })
    .then((raw) => {
      const view = releaseView(raw);
      renderFields(view);
      renderCta(cta, view);
    })
    .catch(() => {
      // 构建期静态基线已是同一 release.json 的渲染；保留它即可。
    });
}
