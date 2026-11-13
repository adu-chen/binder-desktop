/* ───────────────────────────────────────────────────────────
   Binder toolbar / status bar prototype
   5 centered tabs + compact WPS-style ribbon + optional pin.
   All tools use one 24px / 1.6 stroke SVG icon set.
   ─────────────────────────────────────────────────────────── */

(function () {
  "use strict";

  const windowEl = document.getElementById("appWindow");
  const ribbonHost = document.getElementById("ribbonHost");
  const ribbonScroll = document.querySelector(".ts-ribbon-scroll");
  const ribbonInner = document.getElementById("ribbonInner");
  const pinBtn = document.getElementById("pinBtn");
  const popLayer = document.getElementById("popLayer");
  const statusBar = document.getElementById("statusBar");
  const toastEl = document.getElementById("toast");
  const saveDot = document.getElementById("saveDot");
  const saveLabel = document.getElementById("saveLabel");
  const saveTime = document.getElementById("saveTime");
  const sbMessage = document.getElementById("sbMessage");
  const trackBtn = document.getElementById("sbTrack");
  const trackLabel = document.getElementById("trackLabel");
  const zoomValue = document.getElementById("zoomValue");
  const zoomSlider = document.getElementById("zoomSlider");

  let activeGroup = null;
  let activePop = null;
  let pinned = false;
  let saveState = "saved";
  let trackOn = true;
  let zoom = 100;
  let toastTimer = null;
  let messageTimer = null;

  /* ── one icon system ───────────────────────────────────── */
  const ICONS = {
    paste: '<rect x="6" y="4" width="12" height="16" rx="1.5"/><path d="M9 4V2.8h6V4"/><path d="M9 10h6M9 14h6"/>',
    cut: '<circle cx="6" cy="18" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="M8 16 18 4M16 16 6 4"/>',
    copy: '<rect x="8" y="8" width="11" height="12" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4H5.5A1.5 1.5 0 0 0 4 5.5v10A1.5 1.5 0 0 0 5.5 17H8"/>',
    painter: '<rect x="4" y="4" width="14" height="5" rx="1"/><path d="M18 6h2v5h-8v3"/><path d="M10 14h4v6h-4z"/>',
    bold: '<path d="M7 4h5a4 4 0 0 1 0 8H7zM7 12h6a4 4 0 0 1 0 8H7z"/>',
    italic: '<path d="M10 4h7M7 20h7M14 4l-4 16"/>',
    underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 21h14"/>',
    strike: '<path d="M4 12h16M8 7c1-2 7-2 8 1M8 17c1 2 7 2 8-1"/>',
    superscript: '<path d="M4 18 9 7M9 18 4 7"/><path d="M15 10h4V6"/>',
    subscript: '<path d="M4 18 9 7M9 18 4 7"/><path d="M15 14h4v4"/>',
    fontColor: '<path d="M6 18 12 5l6 13M8 14h8"/>',
    highlight: '<path d="M4 20h16M6 16l8-10 4 4-8 8H6z"/>',
    clear: '<path d="M4 16 14 6l4 4-8 8H6z"/><path d="M10 20h10"/>',
    case: '<path d="M4 18 8 6l4 12M5 14h6"/><path d="M15 18l3-8 3 8M16 15h4"/>',
    code: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
    fontUp: '<path d="M4 18 9 6l5 12M6 14h6"/><path d="M18 9v8M15 12h6"/>',
    fontDown: '<path d="M4 18 9 6l5 12M6 14h6"/><path d="M15 13h6"/>',
    bullets: '<circle cx="5" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="17" r="1" fill="currentColor" stroke="none"/><path d="M9 7h11M9 12h11M9 17h11"/>',
    numbering: '<path d="M4 6h2v4M4 14h2v4M4 18h3"/><path d="M10 8h10M10 16h10"/>',
    multilevel: '<path d="M4 6h3M10 6h10M7 12h3M10 12h10M10 18h10"/><path d="M4 16v4h3"/>',
    outdent: '<path d="M4 6h16M10 12h10M10 18h10"/><path d="m4 10-2 2 2 2"/>',
    indent: '<path d="M4 6h16M10 12h10M10 18h10"/><path d="m2 10 2 2-2 2"/>',
    alignLeft: '<path d="M4 6h16M4 10h10M4 14h16M4 18h8"/>',
    alignCenter: '<path d="M4 6h16M7 10h10M4 14h16M8 18h8"/>',
    alignRight: '<path d="M4 6h16M10 10h10M4 14h16M12 18h8"/>',
    alignJustify: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
    lineSpacing: '<path d="M6 4v16M6 4 3 7M6 4l3 3M6 20l-3-3M6 20l3-3M12 7h8M12 12h8M12 17h8"/>',
    spacing: '<path d="M4 4h16M4 20h16"/><path d="M12 8v8M9 11h6"/>',
    shading: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 20 20 4" opacity=".55"/>',
    border: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16"/>',
    quote: '<path d="M7 7H4v5h5V7c0-2-1-3-2-3M17 7h-3v5h5V7c0-2-1-3-2-3"/>',
    codeBlock: '<path d="m8 7-4 5 4 5M16 7l4 5-4 5M13 5l-2 14"/>',
    find: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
    replace: '<path d="M4 8h12l-3-3M20 16H8l3 3"/>',
    selectAll: '<path d="M4 4h4M12 4h4M20 4v4M20 12v4M20 20h-4M12 20H8M4 20v-4M4 12V8"/>',
    stylePane: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M9 4v16"/>',
    table: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 10h16M4 15h16M10 4v16M15 4v16"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><circle cx="9" cy="9" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
    shape: '<rect x="4" y="4" width="9" height="9"/><circle cx="16" cy="16" r="5"/>',
    textbox: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M8 9h8M12 9v6"/>',
    cover: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 9h6M9 13h6"/>',
    page: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>',
    pageBreak: '<path d="M6 3h8l5 5v5H6zM6 16h13v5H6z"/><path d="M3 12h18" stroke-dasharray="2 2"/>',
    columnBreak: '<rect x="4" y="4" width="6" height="16" rx="0.5"/><rect x="14" y="4" width="6" height="16" rx="0.5"/><path d="M12 4v16" stroke-dasharray="2 2"/>',
    sectionBreak: '<path d="M6 3h13v18H6z"/><path d="M3 12h18" stroke-dasharray="2 2"/>',
    field: '<path d="M9 4H7a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h2M15 4h2a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2h-2"/>',
    symbol: '<path d="M12 4v16M5 8l14 8M19 8 5 16"/>',
    formula: '<path d="M5 19 11 5h7M9 12h6"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
    toc: '<path d="M4 6h10M4 12h10M4 18h10M18 6h2M18 12h2M18 18h2"/>',
    header: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16"/>',
    footer: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 15h16"/>',
    pageNumber: '<path d="M9 4 7 20M17 4l-2 16M5 9h16M4 15h16"/>',
    portrait: '<rect x="6" y="3" width="12" height="18" rx="1"/>',
    landscape: '<rect x="3" y="6" width="18" height="12" rx="1"/>',
    watermark: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    accept: '<path d="m5 12 4 4L19 6"/>',
    reject: '<path d="m6 6 12 12M18 6 6 18"/>',
    acceptAll: '<path d="m2 12 3 3 7-7M10 15l2 2 9-9"/>',
    rejectAll: '<path d="m4 4 6 6M10 4 4 10M14 14l6 6M20 14l-6 6"/>',
    prev: '<path d="m15 5-7 7 7 7"/>',
    next: '<path d="m9 5 7 7-7 7"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    sparkle: '<path d="m12 3 1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5z"/><path d="M19 16v4M17 18h4"/>',
    wand: '<path d="m4 20 10-10M12 4l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/><path d="M18 12l.8 2.2L21 15l-2.2.8L18 18l-.8-2.2L15 15l2.2-.8z"/>',
    layout: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16M9 9v11"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    translate: '<path d="M4 5h9M8.5 5v2c0 4-2 7-4.5 8M6 10c2 3 5 5 8 5"/><path d="M14 19l3.5-9 3.5 9M15.5 15h4"/>',
    ruler: '<path d="m4 15 11-11 5 5L9 20z"/><path d="M8 11l2 2M11 8l2 2M5 14l2 2"/>',
    grid: '<rect x="4" y="4" width="16" height="16"/><path d="M4 9h16M4 14h16M9 4v16M14 4v16"/>',
    marks: '<path d="M6 4h9a4 4 0 0 1 0 8H6zM6 12h6a4 4 0 0 1 0 8H6z"/><path d="M6 4v16"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    outline: '<path d="M4 6h4M12 6h8M6 12h4M14 12h6M8 18h4M16 18h4"/>',
    navigation: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16"/>',
    pageView: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M8 7h8M8 11h8M8 15h5"/>',
    pin: '<path d="M9 4h6v5l3 3H6l3-3z"/><path d="M12 12v8"/>',
    dot: '<circle cx="12" cy="12" r="3"/>',
  };

  function svg(name) {
    return `<svg class="rb-svg" viewBox="0 0 24 24" aria-hidden="true">${
      ICONS[name] || ICONS.dot
    }</svg>`;
  }

  /* ── helpers ───────────────────────────────────────────── */
  function esc(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function row(...items) {
    return `<div class="rb-row">${items.join("")}</div>`;
  }

  function stack(...rows) {
    return `<div class="rb-stack">${rows.join("")}</div>`;
  }

  function cluster(body) {
    return `<div class="rb-cluster"><div class="rb-body">${body}</div></div>`;
  }

  function rbBtn(iconName, toast, cls) {
    return `<button type="button" class="rb-btn ${cls || ""}" data-toast="${esc(
      toast
    )}" title="${esc(toast)}" aria-label="${esc(toast)}">${svg(iconName)}</button>`;
  }

  function rbMed(iconName, label, toast, cls) {
    return `<button type="button" class="rb-btn med ${cls || ""}" data-toast="${esc(
      toast
    )}" title="${esc(toast)}">${svg(iconName)}<span class="rb-lbl">${label}</span></button>`;
  }

  function rbBig(iconName, label, toast, cls) {
    return `<button type="button" class="rb-btn big ${cls || ""}" data-toast="${esc(
      toast
    )}" title="${esc(toast)}">${svg(iconName)}<span class="rb-lbl">${label}</span></button>`;
  }

  function rbToggle(label, on, iconName) {
    return `<button type="button" class="rb-toggle ${on ? "on" : ""}" data-toggle="${esc(
      label
    )}" title="${esc(label)}">${iconName ? svg(iconName) : ""}<span class="rb-dot"></span>${label}</button>`;
  }

  function rbSelect(options, current, width) {
    return `<select class="rb-select" style="width:${width || 88}px">${options
      .map((opt) => `<option${opt === current ? " selected" : ""}>${opt}</option>`)
      .join("")}</select>`;
  }

  function rbInput(value, placeholder, width) {
    return `<input class="rb-input" style="width:${width || 120}px" value="${esc(
      value || ""
    )}" placeholder="${esc(placeholder || "")}">`;
  }

  function rbColor(kind, iconName, hex, toast) {
    return `<button type="button" class="rb-color" data-color-kind="${kind}" data-color="${hex}" title="${esc(
      toast
    )}">${svg(iconName)}<i style="background:${hex}"></i></button>`;
  }

  function rbSwatch(hex, toast) {
    return `<button type="button" class="rb-swatch" style="background:${hex}" data-toast="${esc(
      toast
    )}" title="${esc(toast)}"></button>`;
  }

  function rbStyle(name, sample, style) {
    return `<button type="button" class="rb-style" data-toast="应用样式：${esc(
      name
    )}" title="应用样式：${esc(name)}"><span class="sample"${
      style ? ` style="${style}"` : ""
    }>${sample}</span><span class="name">${name}</span></button>`;
  }

  const FONTS = ["等线", "宋体", "黑体", "微软雅黑", "楷体", "Times New Roman"];
  const SIZES = ["小四 · 12", "五号 · 10.5", "四号 · 14", "三号 · 16", "二号 · 22"];
  const FONT_COLORS = [
    { hex: "#0E0C0A", name: "自动 / 深墨" },
    { hex: "#6B6257", name: "灰褐" },
    { hex: "#C24A2A", name: "锈红" },
    { hex: "#D97706", name: "琥珀" },
    { hex: "#B58A2E", name: "金色" },
    { hex: "#2E6F4A", name: "森林绿" },
    { hex: "#0F766E", name: "青绿" },
    { hex: "#2563EB", name: "蓝色" },
    { hex: "#7C3AED", name: "紫色" },
    { hex: "#BE185D", name: "玫红" },
    { hex: "#9CA3AF", name: "浅灰" },
    { hex: "#FFFFFF", name: "白色" },
  ];
  const HIGHLIGHT_COLORS = [
    { hex: "transparent", name: "无颜色" },
    { hex: "#FEF08A", name: "亮黄" },
    { hex: "#BBF7D0", name: "浅绿" },
    { hex: "#BAE6FD", name: "浅蓝" },
    { hex: "#FBCFE8", name: "浅粉" },
    { hex: "#FED7AA", name: "浅橙" },
    { hex: "#E9D5FF", name: "浅紫" },
    { hex: "#D1D5DB", name: "浅灰" },
    { hex: "#FCA5A5", name: "浅红" },
    { hex: "#86EFAC", name: "草绿" },
    { hex: "#93C5FD", name: "天蓝" },
    { hex: "#FDE68A", name: "淡金" },
  ];

  /* ── ribbon builders (no bottom captions) ──────────────── */
  function startRibbon() {
    return [
      cluster(
        `<div class="rb-row" style="align-items:stretch">${rbBig(
          "painter",
          "格式刷",
          "格式刷（双击锁定）"
        )}<div class="rb-mini-grid">${rbBtn("paste", "粘贴")}${rbBtn(
          "cut",
          "剪切"
        )}${rbBtn("copy", "复制")}</div></div>`
      ),
      cluster(
        stack(
          row(
            rbSelect(FONTS, "等线", 96),
            rbSelect(SIZES, "小四 · 12", 84),
            rbBtn("fontUp", "增大字号"),
            rbBtn("fontDown", "减小字号")
          ),
          row(
            rbBtn("bold", "加粗"),
            rbBtn("italic", "倾斜"),
            rbBtn("underline", "下划线"),
            rbBtn("strike", "删除线"),
            rbBtn("superscript", "上标"),
            rbBtn("subscript", "下标"),
            rbColor("font", "fontColor", "#C24A2A", "字体颜色"),
            rbColor("highlight", "highlight", "#FEF08A", "突出显示 / 背景色"),
            rbBtn("case", "更改大小写"),
            rbBtn("code", "行内代码"),
            rbBtn("clear", "清除格式")
          )
        )
      ),
      cluster(
        stack(
          row(
            rbBtn("bullets", "项目符号"),
            rbBtn("numbering", "编号"),
            rbBtn("multilevel", "多级列表"),
            rbBtn("outdent", "减少缩进"),
            rbBtn("indent", "增加缩进")
          ),
          row(
            rbBtn("alignLeft", "左对齐"),
            rbBtn("alignCenter", "居中"),
            rbBtn("alignRight", "右对齐"),
            rbBtn("alignJustify", "两端对齐"),
            rbBtn("lineSpacing", "行距"),
            rbBtn("spacing", "段前 / 段后"),
            rbBtn("shading", "段落底纹"),
            rbBtn("border", "段落边框"),
            rbBtn("quote", "引用"),
            rbBtn("codeBlock", "代码块")
          )
        )
      ),
      cluster(
        row(
          rbStyle("正文", "Aa文"),
          rbStyle("标题 1", "Aa文", "font-weight:600"),
          rbStyle("标题 2", "Aa文", "font-weight:600"),
          rbStyle("标题 3", "Aa文", "font-weight:600"),
          rbBtn("stylePane", "样式窗格（只读）")
        )
      ),
      cluster(
        stack(
          row(rbBtn("find", "查找"), rbBtn("replace", "替换")),
          row(rbBtn("selectAll", "全选"), rbBtn("clear", "清除格式"))
        )
      ),
      cluster(
        `<div class="rb-ai-row">${rbBig("sparkle", "AI 总结", "AI 总结（diff）")}<div class="rb-ai-stack">${rbMed(
          "wand",
          "润色",
          "AI 润色（diff）"
        )}${rbMed("layout", "排版", "AI 排版（diff）")}</div></div>`
      ),
    ].join("");
  }

  function insertRibbon() {
    return [
      cluster(
        row(
          rbBig("cover", "封面", "插入封面"),
          rbBig("page", "空白页", "插入空白页"),
          rbBig("pageBreak", "分页符", "插入分页符")
        )
      ),
      cluster(row(rbBig("table", "表格", "插入表格（8×10）"))),
      cluster(
        row(
          rbBig("image", "图片", "插入图片"),
          rbBig("shape", "形状", "插入形状"),
          rbBig("textbox", "文本框", "插入文本框")
        )
      ),
      cluster(
        row(
          rbBig("field", "域", "插入域"),
          rbBig("symbol", "符号", "插入符号"),
          rbBig("formula", "公式", "插入公式")
        )
      ),
      cluster(row(rbBig("link", "链接", "插入链接"), rbBig("toc", "目录", "插入 / 更新目录"))),
    ].join("");
  }

  function pageRibbon() {
    return [
      cluster(
        stack(
          row(
            rbSelect(["A4", "A3", "A5", "B5", "Letter"], "A4", 62),
            rbBtn("portrait", "纸张方向：纵向", "on"),
            rbBtn("landscape", "纸张方向：横向")
          ),
          row(
            rbSelect(["常规", "窄", "适中", "宽", "自定义"], "常规", 70),
            rbSelect(["1 栏", "2 栏", "3 栏"], "1 栏", 58)
          )
        )
      ),
      cluster(
        stack(
          row(rbMed("pageBreak", "分页符", "插入分页符"), rbMed("columnBreak", "分栏符", "插入分栏符")),
          row(rbMed("sectionBreak", "分节符", "插入分节符"))
        )
      ),
      cluster(
        stack(
          row(
            rbSwatch("#FFFFFF", "页面颜色：纯白"),
            rbSwatch("#FAF8F5", "页面颜色：护眼米黄"),
            rbSwatch("#FDF6E3", "页面颜色：羊皮纸"),
            rbSwatch("#EBF5EE", "页面颜色：豆沙绿")
          ),
          row(rbSelect(["无水印", "机密", "草稿", "自定义"], "无水印", 80), rbBtn("watermark", "自定义水印"))
        )
      ),
      cluster(
        stack(
          row(rbInput("青岛市社保证明查询及打印", "页眉", 190), rbInput("第 1 页", "页脚", 92)),
          row(
            rbBtn("pageNumber", "页码位置"),
            rbToggle("首页不同", true),
            rbToggle("奇偶页不同", false)
          )
        )
      ),
    ].join("");
  }

  function reviewRibbon() {
    return [
      cluster(
        stack(
          row(
            `<button type="button" class="rb-pending" data-toast="打开差异列表"><span>待裁决修改</span><b>2</b></button>`,
            rbBtn("prev", "上一条差异"),
            rbBtn("next", "下一条差异")
          ),
          row(
            rbMed("accept", "接受", "接受当前差异"),
            rbMed("reject", "拒绝", "拒绝当前差异"),
            rbBtn("acceptAll", "全部接受"),
            rbBtn("rejectAll", "全部拒绝"),
            rbMed("list", "差异列表", "打开差异列表")
          )
        )
      ),
    ].join("");
  }

  function viewRibbon() {
    return [
      cluster(
        stack(
          row(rbToggle("标尺", true, "ruler"), rbToggle("网格线", false, "grid")),
          row(rbToggle("编辑标记", true, "marks"), rbToggle("深色纸张", false, "moon"))
        )
      ),
      cluster(
        stack(row(rbMed("outline", "大纲", "打开大纲 / 导航窗格"), rbMed("navigation", "导航窗格", "切换导航窗格")))
      ),
      cluster(stack(row(rbMed("pageView", "页面", "页面视图", "on"), rbMed("outline", "大纲", "大纲视图")))),
    ].join("");
  }

  const RIBBONS = {
    start: startRibbon,
    insert: insertRibbon,
    page: pageRibbon,
    review: reviewRibbon,
    view: viewRibbon,
  };

  /* ── ribbon / pin state ────────────────────────────────── */
  function updateTabs() {
    document.querySelectorAll(".ts-tab").forEach((tab) => {
      const active = tab.dataset.group === activeGroup;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  function setPinned(value) {
    pinned = value;
    pinBtn.classList.toggle("on", pinned);
    pinBtn.title = pinned ? "取消固定工具栏" : "固定工具栏";
    pinBtn.setAttribute("aria-label", pinBtn.title);
    pinBtn.setAttribute("aria-pressed", pinned ? "true" : "false");
  }

  function bindRibbon() {
    ribbonInner.querySelectorAll("[data-toast]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        toast(el.dataset.toast);
      });
    });
    ribbonInner.querySelectorAll("[data-toggle]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        el.classList.toggle("on");
        toast(`${el.dataset.toggle}：${el.classList.contains("on") ? "开" : "关"}`);
      });
    });
    ribbonInner.querySelectorAll("[data-color-kind]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        openColorPop(el.dataset.colorKind, el);
      });
    });
  }

  function clearRibbon(resetPin) {
    ribbonHost.hidden = true;
    ribbonInner.innerHTML = "";
    activeGroup = null;
    updateTabs();
    if (resetPin) setPinned(false);
  }

  function openRibbon(key) {
    if (activeGroup === key) {
      if (pinned) {
        toast("工具栏已固定；点右上角图钉可取消固定");
        return;
      }
      closeRibbon(true);
      return;
    }
    closePop();
    clearRibbon(false);

    const builder = RIBBONS[key];
    if (!builder) return;

    ribbonInner.innerHTML = builder();
    ribbonHost.hidden = false;
    activeGroup = key;
    updateTabs();
    setStateActive(key);
    bindRibbon();
    if (ribbonScroll) ribbonScroll.scrollLeft = 0;
  }

  function closeRibbon(force) {
    if (pinned && !force) return;
    clearRibbon(true);
    setStateActive(null);
  }

  function ensureRibbon(key) {
    if (activeGroup !== key) {
      openRibbon(key);
      return;
    }
    updateTabs();
    setStateActive(key);
  }

  function setStateActive(key) {
    document.querySelectorAll(".ts-state").forEach((el) => {
      el.classList.toggle("on", el.dataset.state === (key || "closed"));
    });
  }

  /* ── status popovers ───────────────────────────────────── */
  function popHead(title) {
    return `<div class="ts-pop-head"><span class="ts-pop-title">${title}</span><button type="button" class="ts-pop-close" data-pop-close aria-label="关闭">×</button></div>`;
  }

  function popHTML(key) {
    if (key === "page") {
      return `${popHead("定位")}
        <div class="ts-pop-row"><span class="k">页码</span><input class="ts-input ts-input-xs" value="1"></div>
        <div class="ts-pop-actions"><button type="button" class="ts-btn" data-toast="跳转到第 1 页（示意）">跳转</button></div>`;
    }

    if (key === "words") {
      const rows = [
        ["页数", "1"],
        ["字数", "214"],
        ["亚洲字符", "198"],
        ["非亚洲语言单词", "12"],
        ["字符数（不计空格）", "236"],
        ["字符数（计空格）", "258"],
        ["段落数", "8"],
        ["行数", "12"],
      ];
      return `${popHead("字数统计")}${rows
        .map(
          ([label, value]) =>
            `<div class="ts-pop-row"><span class="k">${label}</span><span class="v">${value}</span></div>`
        )
        .join("")}`;
    }

    if (key === "format") {
      const items = [
        ["DOCX", true],
        ["Markdown", false],
        ["HTML", false],
        ["纯文本 / 源码", false],
      ];
      return `${popHead("格式 / 会话")}${items
        .map(
          ([label, active]) =>
            `<button type="button" class="ts-menu-item" data-toast="切换格式：${label}">${
              active ? "✓" : "·"
            } ${label}${active ? '<span class="k">当前</span>' : ""}</button>`
        )
        .join("")}`;
    }

    if (key === "pending") {
      return `${popHead("待裁决修改")}
        <div class="ts-diff-row"><span class="file">§1 · 段落</span><span class="add">+12</span><span class="del">−4</span><span class="acts"><button type="button" data-toast="接受 §1">接受</button><button type="button" data-toast="拒绝 §1">拒绝</button></span></div>
        <div class="ts-diff-row"><span class="file">§2 · 表格</span><span class="add">+3</span><span class="del">−1</span><span class="acts"><button type="button" data-toast="接受 §2">接受</button><button type="button" data-toast="拒绝 §2">拒绝</button></span></div>
        <div class="ts-pop-actions"><button type="button" class="ts-btn" data-toast="打开差异列表">差异列表</button><button type="button" class="ts-btn forest" data-toast="全部接受（示意）">全部接受</button></div>`;
    }

    if (key === "mode") {
      return `${popHead("文档模式")}
        <div class="ts-pop-row"><span class="k">编辑</span><span class="v">✓ 当前</span></div>
        <div class="ts-pop-row"><span class="k">只读</span><span class="v">受保护时</span></div>
        <div class="ts-pop-row"><span class="k">查看</span><span class="v">—</span></div>
        <div class="ts-pop-actions"><button type="button" class="ts-btn" data-toast="只读原因：当前文档有受保护块">查看原因</button></div>`;
    }

    if (key === "zoom") {
      return `${popHead("缩放")}${[50, 75, 100, 125, 150, 200]
        .map(
          (value) =>
            `<button type="button" class="ts-menu-item" data-zoom-set="${value}">${value}%${
              value === zoom ? '<span class="k">当前</span>' : ""
            }</button>`
        )
        .join("")}`;
    }

    return `${popHead("更多状态")}
      <div class="ts-pop-row"><span class="k">编码</span><span class="v">UTF-8</span></div>
      <div class="ts-pop-row"><span class="k">换行</span><span class="v">LF</span></div>
      <div class="ts-pop-row"><span class="k">样式提示</span><span class="v">1</span></div>
      <div class="ts-pop-row"><span class="k">视图</span><span class="v">页面</span></div>
      <div class="ts-pop-row"><span class="k">AI 模型</span><span class="v">deepseek-chat</span></div>
      <div class="ts-pop-empty">低频状态收纳；不占用主状态栏。</div>`;
  }

  function bindPop(pop) {
    pop.querySelector("[data-pop-close]")?.addEventListener("click", (event) => {
      event.stopPropagation();
      closePop();
    });
    pop.querySelectorAll("[data-toast]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        toast(el.dataset.toast);
      });
    });
    pop.querySelectorAll("[data-zoom-set]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        setZoom(Number(el.dataset.zoomSet));
        closePop();
      });
    });
  }

  function positionPop(pop, anchor) {
    const w = windowEl.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const width = pop.offsetWidth || 250;
    let left = a.left - w.left;
    if (left + width > w.width - 8) left = a.right - w.left - width;
    left = Math.max(8, Math.min(left, w.width - width - 8));
    pop.style.left = `${left}px`;
    pop.style.bottom = "28px";
  }

  function positionColorPop(pop, anchor) {
    const w = windowEl.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const width = pop.offsetWidth || 196;
    let left = Math.max(8, Math.min(a.left - w.left, w.width - width - 8));
    let top = a.bottom - w.top + 5;
    if (top + pop.offsetHeight > w.height - 28) {
      top = a.top - w.top - pop.offsetHeight - 5;
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(8, top)}px`;
    pop.style.bottom = "auto";
  }

  function bindColorPop(pop, anchor, kind) {
    pop.querySelector("[data-pop-close]")?.addEventListener("click", (event) => {
      event.stopPropagation();
      closePop();
    });
    pop.querySelectorAll("[data-color-pick]").forEach((cell) => {
      cell.addEventListener("click", (event) => {
        event.stopPropagation();
        const color = cell.dataset.colorPick;
        const bar = anchor.querySelector("i");
        if (bar) {
          bar.style.background = color === "transparent" ? "transparent" : color;
          bar.classList.toggle("none", color === "transparent");
        }
        anchor.title = `${kind === "font" ? "字体颜色" : "突出显示 / 背景色"}：${cell.dataset.colorName}`;
        toast(`${kind === "font" ? "字体颜色" : "突出显示 / 背景色"}：${cell.dataset.colorName}`);
        closePop();
      });
    });
  }

  function openColorPop(kind, anchor) {
    const key = `color-${kind}`;
    if (activePop === key) {
      closePop();
      return;
    }
    closePop();

    const isFont = kind === "font";
    const colors = isFont ? FONT_COLORS : HIGHLIGHT_COLORS;
    const pop = document.createElement("div");
    pop.className = "ts-pop ts-color-pop";
    pop.dataset.pop = key;
    pop.innerHTML = `${popHead(isFont ? "字体颜色" : "突出显示 / 背景色")}
      <div class="ts-color-grid">${colors
        .map(
          (c) =>
            `<button type="button" class="ts-color-cell${
              c.hex === "transparent" ? " none" : ""
            }" style="${
              c.hex === "transparent" ? "background-color:transparent" : `background:${c.hex}`
            }" data-color-pick="${c.hex}" data-color-name="${esc(c.name)}" title="${esc(
              c.name
            )}"></button>`
        )
        .join("")}</div>
      <div class="ts-color-note">${
        isFont ? "应用到选中文字；不改变段落样式" : "应用到选中文字的背景色"
      }</div>`;
    popLayer.appendChild(pop);
    positionColorPop(pop, anchor);
    bindColorPop(pop, anchor, kind);

    activePop = key;
    anchor.classList.add("on");
    setStateActive(activeGroup || null);
  }

  function openPop(key, anchor) {
    if (activePop === key) {
      closePop();
      return;
    }
    closePop();
    closeRibbon(false);

    const pop = document.createElement("div");
    pop.className = `ts-pop${["words", "pending", "more"].includes(key) ? " wide" : ""}`;
    pop.dataset.pop = key;
    pop.innerHTML = popHTML(key);
    popLayer.appendChild(pop);
    positionPop(pop, anchor);
    bindPop(pop);

    activePop = key;
    anchor.classList.add("on");
    setStateActive(key === "more" ? "overflow" : null);
  }

  function closePop() {
    const had = activePop;
    popLayer.innerHTML = "";
    document.querySelectorAll("[data-pop].on, .ts-act.on, .rb-color.on").forEach((el) =>
      el.classList.remove("on")
    );
    activePop = null;
    if (had) setStateActive(activeGroup || null);
  }

  function openExport(anchor) {
    closePop();
    closeRibbon(true);
    const pop = document.createElement("div");
    pop.className = "ts-pop";
    pop.style.width = "230px";
    pop.innerHTML = `${popHead("导出 / 转换")}
      <button type="button" class="ts-menu-item" data-export="PDF">PDF<span class="k">先保存</span></button>
      <button type="button" class="ts-menu-item" data-export="DOCX">DOCX<span class="k">当前格式</span></button>
      <button type="button" class="ts-menu-item" data-export="Markdown">Markdown<span class="k">.md</span></button>
      <button type="button" class="ts-menu-item" data-export="TXT">纯文本<span class="k">.txt</span></button>`;
    popLayer.appendChild(pop);

    const w = windowEl.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const width = pop.offsetWidth || 230;
    let left = a.left - w.left;
    left = Math.max(8, Math.min(left, w.width - width - 8));
    pop.style.left = `${left}px`;
    pop.style.top = "78px";

    pop.querySelector("[data-pop-close]")?.addEventListener("click", closePop);
    pop.querySelectorAll("[data-export]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        toast(`导出 ${el.dataset.export}（示意）`);
        closePop();
      });
    });

    anchor.classList.add("on");
    setStateActive(null);
  }

  /* ── save / zoom / track / message ─────────────────────── */
  function nowHM() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }

  function renderSave(state, time) {
    saveDot.className = `ts-dot${state === "saving" ? " gold" : state === "error" ? " rust" : ""}`;
    saveLabel.textContent = state === "saving" ? "保存中" : state === "error" ? "保存失败" : "已保存";
    saveTime.textContent = state === "saving" ? "" : time || saveTime.textContent || "14:32";
  }

  function doSave() {
    if (saveState === "saving") return;
    closePop();
    saveState = "saving";
    renderSave("saving");
    setMessage("正在保存…");
    window.setTimeout(() => {
      saveState = "saved";
      renderSave("saved", nowHM());
      setMessage("已保存");
      toast(`已保存 ${saveTime.textContent}`);
    }, 700);
  }

  function setMessage(text) {
    sbMessage.textContent = text;
    window.clearTimeout(messageTimer);
    if (text !== "就绪") {
      messageTimer = window.setTimeout(() => {
        sbMessage.textContent = "就绪";
      }, 2800);
    }
  }

  function setTrack(on) {
    trackOn = on;
    trackBtn.classList.toggle("on", on);
    trackLabel.textContent = `修订:${on ? "开" : "关"}`;
    toast(`修订：${on ? "开" : "关"}`);
  }

  function setZoom(value) {
    zoom = Math.max(50, Math.min(200, Math.round(value / 10) * 10));
    zoomValue.textContent = `${zoom}%`;
    if (zoomSlider) zoomSlider.value = String(zoom);
  }

  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 1800);
  }

  /* ── global events ─────────────────────────────────────── */
  document.querySelectorAll(".ts-tab").forEach((tab) => {
    tab.addEventListener("click", (event) => {
      event.stopPropagation();
      openRibbon(tab.dataset.group);
    });
  });

  pinBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    setPinned(!pinned);
    toast(pinned ? "工具栏已固定" : "工具栏已取消固定");
  });

  document.querySelectorAll("[data-act]").forEach((el) => {
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      if (el.dataset.act === "save") doSave();
      if (el.dataset.act === "export") openExport(el);
      if (el.dataset.act === "print") {
        toast("先保存 → 预览打印（示意）");
        setMessage("准备打印…");
      }
    });
  });

  statusBar.addEventListener("click", (event) => {
    const target = event.target.closest("[data-pop], [data-save], [data-track], [data-ai], [data-zoom]");
    if (!target) return;
    event.stopPropagation();

    if (target.dataset.pop) {
      openPop(target.dataset.pop, target);
      return;
    }
    if (target.hasAttribute("data-save")) {
      doSave();
      return;
    }
    if (target.hasAttribute("data-track")) {
      setTrack(!trackOn);
      return;
    }
    if (target.hasAttribute("data-ai")) {
      ensureRibbon("start");
      setMessage("AI 快捷入口在「开始」右侧");
      window.setTimeout(() => {
        if (ribbonScroll) ribbonScroll.scrollLeft = ribbonScroll.scrollWidth;
      }, 40);
      return;
    }
    if (target.dataset.zoom) {
      setZoom(zoom + Number(target.dataset.zoom));
    }
  });

  if (zoomSlider) {
    zoomSlider.addEventListener("input", (event) => {
      setZoom(Number(event.target.value));
    });
  }

  document.querySelectorAll(".ts-state").forEach((el) => {
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      const state = el.dataset.state;
      if (state === "closed") {
        closeAll(true);
        return;
      }
      if (state === "overflow") {
        openPop("more", document.querySelector(".ts-sb-more"));
        return;
      }
      openRibbon(state);
    });
  });

  document.querySelectorAll("[data-theme]").forEach((el) => {
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      const dark = el.dataset.theme === "dark";
      windowEl.classList.toggle("theme-dark", dark);
      document.querySelectorAll("[data-theme]").forEach((btn) => {
        btn.classList.toggle("on", btn === el);
      });
    });
  });

  document.addEventListener("pointerdown", (event) => {
    if (
      event.target.closest(
        ".ts-ribbon, .ts-toolbar, .ts-status, .ts-pop, .ts-states, .ts-state"
      )
    ) {
      return;
    }
    closeAll(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAll(false);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      doSave();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      ensureRibbon("start");
      toast("查找 / 替换（⌘F）");
      return;
    }
    if (event.altKey && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      const keys = ["start", "insert", "page", "review", "view"];
      openRibbon(keys[Number(event.key) - 1]);
    }
  });

  function closeAll(force) {
    closePop();
    closeRibbon(force);
    setStateActive(activeGroup || null);
  }

  /* initial state */
  renderSave("saved", "14:32");
  setStateActive(null);
  setPinned(false);

  /* deep links: ?group=start&theme=dark&pop=words&menu=export&pin=1 */
  const params = new URLSearchParams(window.location.search);
  const deepGroup = params.get("group");
  const deepKey = deepGroup === "format" || deepGroup === "ai" ? "start" : deepGroup;
  const deepPop = params.get("pop");

  if (params.get("theme") === "dark") {
    windowEl.classList.add("theme-dark");
    document.querySelectorAll("[data-theme]").forEach((btn) => {
      btn.classList.toggle("on", btn.dataset.theme === "dark");
    });
  }

  if (deepKey && RIBBONS[deepKey]) {
    openRibbon(deepKey);
    if (params.get("pin") === "1") {
      setPinned(true);
      toast("工具栏已固定");
    }
  }

  if (deepPop) {
    const anchor =
      deepPop === "more"
        ? document.querySelector(".ts-sb-more")
        : document.querySelector(`[data-pop="${deepPop}"]`);
    if (anchor) {
      window.setTimeout(() => openPop(deepPop, anchor), 30);
    }
  }

  if (params.get("menu") === "export") {
    window.setTimeout(() => openExport(document.querySelector('[data-act="export"]')), 30);
  }

  if (params.get("color") === "font" || params.get("color") === "highlight") {
    window.setTimeout(
      () =>
        openColorPop(
          params.get("color"),
          document.querySelector(`[data-color-kind="${params.get("color")}"]`)
        ),
      30
    );
  }
})();
