import type {
  HtmlCanvasInteractionMode,
  HtmlCanvasWidthPreset,
  HtmlHotPatchCommand,
  HtmlParseMap,
  HtmlProbeIncomingMessage,
  HtmlRuntimeProbeAssertion,
  HtmlRuntimeProbeError,
  HtmlRuntimeProbeReport,
} from "./types";
import { inspectHtmlSourceIntegrity } from "./vault";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167
 * type:     DATA
 * chain:    ED-EDIT, PRV-VIEW
 * rules:    BR-ED-DATA-010, BR-PRV-DATA-004
 * boundary: in=HtmlSourceParseMapAndProbeOptions | out=InstrumentedPreviewCopyValidatedProbeMessagesAndFrozenPrintHtml | does_not=mutate_disk_source_or_bypass_csp
 */

const NON_INSPECTABLE_TAGS = new Set([
  "html",
  "head",
  "meta",
  "link",
  "title",
  "style",
  "script",
  "base",
  "noscript",
]);

const ALLOWED_PROBE_TYPES = new Set([
  "binder-html:ready",
  "binder-html:select",
  "binder-html:commit_text",
  "binder-html:resize",
  "binder-html:probe_report",
  "binder-html:frozen_snapshot",
]);

export interface PreviewProbeOptions {
  mode: HtmlCanvasInteractionMode;
  canvasWidth: HtmlCanvasWidthPreset;
  /** 仅当文档已授信可运行隔离沙箱脚本时为 true；未授信静态安全态必须为 false。 */
  includeScript: boolean;
  /** 预览实例纪元（仅在重建 iframe 时递增），缺省回退 parseMap.version。 */
  probeVersion?: number;
}

function formatCanvasMaxWidth(width: HtmlCanvasWidthPreset): string {
  return width === "full" ? "100%" : `${width}px`;
}

function buildProbeStyleBlock(canvasWidth: HtmlCanvasWidthPreset): string {
  const maxWidth = formatCanvasMaxWidth(canvasWidth);
  return `<style data-binder-probe-style="1">
:root { --binder-canvas-max-width: ${maxWidth}; }
html[data-binder-mode="inspect"] [data-binder-sid]:hover { outline: 1px dashed #2563eb !important; outline-offset: 1px; cursor: pointer; }
html[data-binder-mode="inspect"] [data-binder-selected="1"] { outline: 2px solid #2563eb !important; outline-offset: 2px; }
html[data-binder-mode="inspect"] [data-binder-editing="1"] { outline: 2px solid #0f766e !important; background: rgba(15, 118, 110, 0.06); cursor: text; }
@media print {
  [data-binder-sid] { outline: none !important; }
  [data-binder-probe-ui="1"] { display: none !important; }
}
</style>`;
}

function buildProbeScriptBlock(version: number, mode: HtmlCanvasInteractionMode): string {
  const safeMode = mode === "inspect" ? "inspect" : "browse";
  return `<script data-binder-probe="1">(function(){
var V=${Math.max(1, Math.floor(version))};
var mode=${JSON.stringify(safeMode)};
var errors=[];
var selectedEl=null;
var editingEl=null;
document.documentElement.setAttribute("data-binder-mode",mode);
function post(msg){try{window.parent&&window.parent.postMessage(msg,"*");}catch(_){}}
window.addEventListener("error",function(e){
  errors.push({kind:"error",message:String(e.message||"Script error"),line:e.lineno||undefined,col:e.colno||undefined});
  if(errors.length>50)errors.shift();
});
window.addEventListener("unhandledrejection",function(e){
  errors.push({kind:"unhandledrejection",message:String(e.reason&&e.reason.message?e.reason.message:e.reason||"Unhandled rejection")});
  if(errors.length>50)errors.shift();
});
var origErr=console.error;
console.error=function(){
  try{errors.push({kind:"console_error",message:Array.prototype.slice.call(arguments).map(String).join(" ")});if(errors.length>50)errors.shift();}catch(_){}
  if(origErr)return origErr.apply(console,arguments);
};
function selectEl(el){
  if(selectedEl)selectedEl.removeAttribute("data-binder-selected");
  selectedEl=el;
  if(selectedEl)selectedEl.setAttribute("data-binder-selected","1");
}
function finishEdit(commit){
  if(!editingEl)return;
  var el=editingEl;
  editingEl=null;
  el.removeAttribute("contenteditable");
  el.removeAttribute("data-binder-editing");
  if(commit){
    var sid=Number(el.getAttribute("data-binder-sid"));
    if(sid>0)post({type:"binder-html:commit_text",v:V,sid:sid,text:el.textContent||""});
  }
}
document.addEventListener("click",function(e){
  if(mode!=="inspect")return;
  var target=e.target&&e.target.closest?e.target.closest("[data-binder-sid]"):null;
  if(!target)return;
  if(editingEl&&editingEl!==target)finishEdit(true);
  e.preventDefault();
  e.stopPropagation();
  selectEl(target);
  var sid=Number(target.getAttribute("data-binder-sid"));
  post({type:"binder-html:select",v:V,sid:sid,tag:target.tagName.toLowerCase(),text:(target.textContent||"").slice(0,240)});
},true);
document.addEventListener("dblclick",function(e){
  if(mode!=="inspect")return;
  var target=e.target&&e.target.closest?e.target.closest("[data-binder-sid]"):null;
  if(!target)return;
  e.preventDefault();
  e.stopPropagation();
  selectEl(target);
  editingEl=target;
  target.setAttribute("contenteditable","true");
  target.setAttribute("data-binder-editing","1");
  target.focus();
},true);
document.addEventListener("keydown",function(e){
  if(!editingEl)return;
  if(e.key==="Escape"){e.preventDefault();finishEdit(false);}
  else if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();finishEdit(true);}
},true);
document.addEventListener("focusout",function(e){
  if(editingEl&&e.target===editingEl)finishEdit(true);
},true);
function collectReport(){
  var vw=document.documentElement.clientWidth||window.innerWidth||0;
  var overflowSids=[];
  var nodes=document.querySelectorAll("[data-binder-sid]");
  for(var i=0;i<nodes.length;i++){
    var r=nodes[i].getBoundingClientRect();
    if(vw>0&&r.right>vw+2){
      var s=Number(nodes[i].getAttribute("data-binder-sid"));
      if(s>0)overflowSids.push(s);
    }
  }
  var assertions=[];
  if(typeof window.__binderAssert==="function"){
    try{
      var res=window.__binderAssert();
      if(Array.isArray(res)){
        for(var j=0;j<res.length;j++){
          var a=res[j];
          assertions.push({name:String(a&&a.name||("assert_"+j)),passed:Boolean(a&&a.passed),detail:a&&a.detail?String(a.detail):undefined});
        }
      }
    }catch(err){
      assertions.push({name:"__binderAssert",passed:false,detail:String(err&&err.message||err)});
    }
  }
  return {
    ok:errors.length===0&&overflowSids.length===0&&assertions.every(function(a){return a.passed;}),
    mode:"runtime",
    timestamp:Date.now(),
    errors:errors.slice(),
    overflowSids:overflowSids.slice(0,50),
    assertions:assertions,
    viewportWidth:vw,
    scrollHeight:document.documentElement.scrollHeight||0,
    elementCount:nodes.length
  };
}
window.addEventListener("message",function(e){
  var d=e.data;
  if(!d||d.type!=="binder-html:hot_patch"||d.v!==V||!d.patch)return;
  var p=d.patch;
  if(p.kind==="set_mode"){
    if(editingEl)finishEdit(true);
    mode=p.mode==="inspect"?"inspect":"browse";
    document.documentElement.setAttribute("data-binder-mode",mode);
  }else if(p.kind==="set_canvas_width"){
    document.documentElement.style.setProperty("--binder-canvas-max-width",p.width==="full"?"100%":(p.width+"px"));
  }else if(p.kind==="select_sid"){
    var el=p.sid?document.querySelector('[data-binder-sid="'+p.sid+'"]'):null;
    selectEl(el);
    if(el&&el.scrollIntoView)el.scrollIntoView({block:"center",behavior:"smooth"});
  }else if(p.kind==="set_text"){
    var t=document.querySelector('[data-binder-sid="'+p.sid+'"]');
    if(t)t.textContent=String(p.text||"");
  }else if(p.kind==="set_style"){
    var st=document.querySelector('[data-binder-sid="'+p.sid+'"]');
    if(st&&p.styles){
      for(var k in p.styles){
        if(!Object.prototype.hasOwnProperty.call(p.styles,k))continue;
        var val=p.styles[k];
        if(val===null||val==="")st.style.removeProperty(k);
        else st.style.setProperty(k,String(val));
      }
    }
  }else if(p.kind==="set_css_token"){
    document.documentElement.style.setProperty(String(p.name),String(p.value));
  }else if(p.kind==="patch_json_island"){
    var island=document.getElementById(String(p.islandId))||document.querySelector('script[type="application/json"][data-binder-data="'+String(p.islandId)+'"]');
    if(island){
      try{
        var cur=JSON.parse(island.textContent||"{}");
        var next=Object.assign({},cur,p.patch||{});
        island.textContent=JSON.stringify(next,null,2);
        window.dispatchEvent(new CustomEvent("binder:data-updated",{detail:{islandId:p.islandId,data:next}}));
      }catch(_){}
    }
  }else if(p.kind==="run_probe"){
    post({type:"binder-html:probe_report",v:V,report:collectReport()});
  }else if(p.kind==="capture_frozen_snapshot"){
    if(editingEl)finishEdit(true);
    var clone=document.documentElement.cloneNode(true);
    var toRemove=clone.querySelectorAll('script,[data-binder-probe-style="1"]');
    for(var r=0;r<toRemove.length;r++)toRemove[r].remove();
    var marked=clone.querySelectorAll("[data-binder-sid],[data-binder-selected],[data-binder-editing]");
    for(var m=0;m<marked.length;m++){
      marked[m].removeAttribute("data-binder-sid");
      marked[m].removeAttribute("data-binder-selected");
      marked[m].removeAttribute("data-binder-editing");
    }
    post({type:"binder-html:frozen_snapshot",v:V,html:"<!doctype html>\\n"+clone.outerHTML});
  }
});
post({type:"binder-html:ready",v:V});
var lastH=0;
function emitHeight(){
  var h=Math.max(document.documentElement?document.documentElement.scrollHeight:0,document.body?document.body.scrollHeight:0);
  if(h>0&&Math.abs(h-lastH)>4){lastH=h;post({type:"binder-html:resize",v:V,height:h});}
}
if(typeof ResizeObserver==="function"&&document.documentElement){
  try{new ResizeObserver(emitHeight).observe(document.documentElement);}catch(_){}
}
window.addEventListener("load",emitHeight);
setTimeout(emitHeight,50);
})();</script>`;
}

/**
 * 仅针对内存预览拷贝注入临时 `data-binder-sid` 与版本化探针，
 * 绝不修改真值源码；未授信静态安全态不注入任何脚本。
 */
export function injectHtmlPreviewProbe(
  source: string,
  parseMap: HtmlParseMap,
  options: PreviewProbeOptions,
): string {
  const insertions: Array<{ offset: number; text: string }> = [];
  for (const el of parseMap.elements) {
    if (NON_INSPECTABLE_TAGS.has(el.tag)) continue;
    const rawStartTag = source.slice(el.startTag[0], el.startTag[1]);
    if (!rawStartTag.startsWith("<") || /\bdata-binder-sid\s*=/i.test(rawStartTag)) continue;
    const closeIdx = rawStartTag.endsWith("/>") ? el.startTag[1] - 2 : el.startTag[1] - 1;
    if (closeIdx <= el.startTag[0]) continue;
    insertions.push({ offset: closeIdx, text: ` data-binder-sid="${el.sid}"` });
  }

  let instrumented = source;
  insertions.sort((a, b) => b.offset - a.offset);
  for (const ins of insertions) {
    instrumented = instrumented.slice(0, ins.offset) + ins.text + instrumented.slice(ins.offset);
  }

  const styleBlock = buildProbeStyleBlock(options.canvasWidth);
  const probeVersion = options.probeVersion ?? parseMap.version;
  const scriptBlock = options.includeScript ? buildProbeScriptBlock(probeVersion, options.mode) : "";

  if (/<\/head\s*>/i.test(instrumented)) {
    instrumented = instrumented.replace(/<\/head\s*>/i, (m) => `${styleBlock}\n${m}`);
  } else {
    instrumented = `${styleBlock}\n${instrumented}`;
  }

  if (scriptBlock) {
    if (/<\/body\s*>/i.test(instrumented)) {
      instrumented = instrumented.replace(/<\/body\s*>/i, (m) => `${scriptBlock}\n${m}`);
    } else {
      instrumented = `${instrumented}\n${scriptBlock}`;
    }
  }

  return instrumented;
}

/**
 * 严格白名单与版本围栏校验来自沙箱 `iframe` 的 `postMessage`，
 * 丢弃版本不匹配、结构残缺或非白名单类型的消息（A-SYS-I-P-07 §2）。
 */
export function parseProbeMessage(
  raw: unknown,
  expectedVersion: number,
): HtmlProbeIncomingMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== "string" || !ALLOWED_PROBE_TYPES.has(obj.type)) return null;
  if (typeof obj.v !== "number" || obj.v !== expectedVersion) return null;

  switch (obj.type) {
    case "binder-html:ready":
      return { type: "binder-html:ready", v: obj.v };
    case "binder-html:select":
      if (typeof obj.sid !== "number" || obj.sid <= 0 || typeof obj.tag !== "string") return null;
      return {
        type: "binder-html:select",
        v: obj.v,
        sid: obj.sid,
        tag: obj.tag,
        text: typeof obj.text === "string" ? obj.text : "",
      };
    case "binder-html:commit_text":
      if (typeof obj.sid !== "number" || obj.sid <= 0 || typeof obj.text !== "string") return null;
      return {
        type: "binder-html:commit_text",
        v: obj.v,
        sid: obj.sid,
        text: obj.text,
      };
    case "binder-html:resize":
      if (typeof obj.height !== "number" || !Number.isFinite(obj.height) || obj.height <= 0) return null;
      return {
        type: "binder-html:resize",
        v: obj.v,
        height: Math.min(40_000, Math.max(200, Math.round(obj.height))),
      };
    case "binder-html:probe_report": {
      const rep = obj.report as Record<string, unknown> | undefined;
      if (!rep || typeof rep !== "object" || typeof rep.ok !== "boolean") return null;
      const errors: HtmlRuntimeProbeError[] = Array.isArray(rep.errors)
        ? rep.errors
            .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
            .map((e) => ({
              kind:
                e.kind === "unhandledrejection" || e.kind === "console_error" ? e.kind : "error",
              message: String(e.message ?? ""),
              ...(typeof e.line === "number" ? { line: e.line } : {}),
              ...(typeof e.col === "number" ? { col: e.col } : {}),
            }))
        : [];
      const overflowSids = Array.isArray(rep.overflowSids)
        ? rep.overflowSids.filter((n): n is number => typeof n === "number" && n > 0)
        : [];
      const assertions: HtmlRuntimeProbeAssertion[] = Array.isArray(rep.assertions)
        ? rep.assertions
            .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
            .map((a) => ({
              name: String(a.name ?? ""),
              passed: Boolean(a.passed),
              ...(typeof a.detail === "string" ? { detail: a.detail } : {}),
            }))
        : [];
      return {
        type: "binder-html:probe_report",
        v: obj.v,
        report: {
          ok: rep.ok,
          mode: rep.mode === "static" ? "static" : "runtime",
          timestamp: typeof rep.timestamp === "number" ? rep.timestamp : Date.now(),
          errors,
          overflowSids,
          assertions,
          viewportWidth: typeof rep.viewportWidth === "number" ? rep.viewportWidth : 0,
          scrollHeight: typeof rep.scrollHeight === "number" ? rep.scrollHeight : 0,
          elementCount: typeof rep.elementCount === "number" ? rep.elementCount : 0,
        },
      };
    }
    case "binder-html:frozen_snapshot":
      if (typeof obj.html !== "string") return null;
      return { type: "binder-html:frozen_snapshot", v: obj.v, html: obj.html };
    default:
      return null;
  }
}

/** 构造发往沙箱预览 `iframe` 的版本化热补丁消息。 */
export function buildHotPatchEnvelope(version: number, patch: HtmlHotPatchCommand) {
  return {
    type: "binder-html:hot_patch" as const,
    v: version,
    patch,
  };
}

/** 在未授信静态安全态或无活跃 `iframe` 时提供确定性静态健康体检报告。 */
export function buildStaticProbeReport(
  source: string,
  parseMap: HtmlParseMap,
  canvasWidth: HtmlCanvasWidthPreset,
): HtmlRuntimeProbeReport {
  const integrity = inspectHtmlSourceIntegrity(source);
  const errors: HtmlRuntimeProbeError[] = [];
  if (integrity.truncated) {
    errors.push({
      kind: "error",
      message: "HTML 缺少 </html> 闭合标签（文件可能被截断）",
    });
  }
  return {
    ok: errors.length === 0,
    mode: "static",
    timestamp: Date.now(),
    errors,
    overflowSids: [],
    assertions: [],
    viewportWidth: canvasWidth === "full" ? 0 : canvasWidth,
    scrollHeight: 0,
    elementCount: parseMap.elements.length,
  };
}

/**
 * 生成确定性的定宽定格打印 HTML 快照：
 * 1. 剥离所有 `<script>`、临时 `data-binder-sid` 与编辑态覆盖样式；
 * 2. 强制暂停 CSS 动画与过渡（定格当前帧）并按当前版心宽度约束 `@media print` 防止横向截断。
 */
export function buildFrozenPrintHtml(
  source: string,
  options: { canvasWidth: HtmlCanvasWidthPreset; title?: string },
): string {
  const maxWidth = formatCanvasMaxWidth(options.canvasWidth);
  let frozen = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*\bdata-binder-probe-style\s*=\s*["']1["'][^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/\sdata-binder-(?:sid|selected|editing|mode)="[^"]*"/gi, "");

  const printFreezeCss = `<style data-binder-print-freeze="1">
*, *::before, *::after {
  animation-play-state: paused !important;
  transition: none !important;
}
html, body {
  max-width: ${maxWidth} !important;
  margin-left: auto !important;
  margin-right: auto !important;
  overflow-x: hidden !important;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
@page { margin: 12mm; }
@media print {
  [data-binder-probe-ui="1"] { display: none !important; }
}
</style>`;

  if (/<\/head\s*>/i.test(frozen)) {
    frozen = frozen.replace(/<\/head\s*>/i, (m) => `${printFreezeCss}\n${m}`);
  } else {
    const safeTitle = (options.title ?? "Binder HTML 打印快照").replace(/</g, "&lt;");
    frozen = `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title>${printFreezeCss}</head><body>${frozen}</body></html>`;
  }
  return frozen;
}
