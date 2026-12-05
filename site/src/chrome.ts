/**
 * WEB / M3 · 顶栏反色与 5 个幕次刻度
 *
 * 一个 rAF 合并滚动边界：封底 top <= 40 时顶栏/刻度转墨，回到 > 48 恢复纸色；
 * 8px 迟滞避免边界抖动。当前幕以视口 96px 阅读线判定。
 * 只改 class/颜色，不改布局，因此无 CLS。
 */

const TOPBAR_INK_AT = 40;
const TOPBAR_PAPER_AT = 48;
const SECTION_LINE = 96;

export function mountChrome(): void {
  const topbar = document.querySelector<HTMLElement>(".topbar");
  const index = document.querySelector<HTMLElement>("[data-section-index]");
  const links = [...document.querySelectorAll<HTMLAnchorElement>("[data-section-link]")];
  const footer = document.querySelector<HTMLElement>("#release");
  if (!topbar || !footer || links.length !== 5) return;

  let frame = 0;
  let ink = false;
  let current = "";

  const setInk = (next: boolean): void => {
    if (next === ink) return;
    ink = next;
    topbar.classList.toggle("is-ink", next);
    index?.classList.toggle("is-ink", next);
  };

  const update = (): void => {
    frame = 0;

    const footerTop = footer.getBoundingClientRect().top;
    if (!ink && footerTop <= TOPBAR_INK_AT) setInk(true);
    else if (ink && footerTop > TOPBAR_PAPER_AT) setInk(false);

    let active = links[0];
    for (const link of links) {
      const id = link.dataset.sectionLink;
      if (!id) continue;
      const section = document.getElementById(id);
      if (section && section.getBoundingClientRect().top <= SECTION_LINE) active = link;
    }
    const nextId = active?.dataset.sectionLink ?? "";
    if (nextId === current) return;
    current = nextId;
    for (const link of links) {
      const on = link === active;
      link.classList.toggle("is-current", on);
      if (on) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  };

  const requestUpdate = (): void => {
    if (frame !== 0) return;
    frame = window.requestAnimationFrame(update);
  };

  window.addEventListener("scroll", requestUpdate, { passive: true });
  window.addEventListener("resize", requestUpdate);
  update();
}
