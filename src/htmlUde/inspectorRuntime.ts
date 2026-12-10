import type {
  HtmlCanvasInteractionMode,
  HtmlCanvasWidthPreset,
  HtmlHotPatchCommand,
  HtmlParseMap,
  HtmlProbeBrokenAsset,
  HtmlProbeIncomingMessage,
  HtmlProbeOverlapPair,
  HtmlProbeOverflowNode,
  HtmlProbeReportV2,
  HtmlRuntimeProbeError,
} from "./types";
import { inspectHtmlSourceIntegrity } from "./vault";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167
 * type:     DATA
 * chain:    ED-EDIT, PRV-VIEW
 * rules:    BR-ED-DATA-010, BR-PRV-DATA-004
 * boundary: in=HtmlSourceParseMapAndProbeOptions | out=InstrumentedPreviewCopyWithConstantProbeHashAndValidatedProbeMessages | does_not=mutate_disk_source_or_bypass_csp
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
  "binder-html:context_menu",
  "binder-html:flush_ack",
  "binder-html:resize",
  "binder-html:probe_report",
  "binder-html:frozen_snapshot",
]);

const MAX_REPORT_ERRORS = 40;
const MAX_BROKEN_ASSETS = 20;
const MAX_OVERFLOW_NODES = 40;
const MAX_OVERLAP_PAIRS = 20;

export interface PreviewProbeOptions {
  mode: HtmlCanvasInteractionMode;
  canvasWidth: HtmlCanvasWidthPreset;
  /** 仅用于兼容旧调用；ED-HTML-1-1B 起探针恒注入（由 probeHash 进入 inspect 层）。 */
  includeScript: boolean;
  /** 预览实例纪元（仅在重建 iframe 时递增），缺省回退 parseMap.version。 */
  probeVersion?: number;
}

function formatCanvasMaxWidth(width: HtmlCanvasWidthPreset): string {
  if (width === "full") return "100%";
  return width === "a4" ? "794px" : `${width}px`;
}

/**
 * 编辑器探针脚本常量：内容是编译期固定的，不含文档数据。
 * 注入时版本/模式通过 `<script data-v data-mode>` 属性传递，保证脚本文本哈希稳定，
 * 从而让 `getHtmlInspectorProbeHash()` 在 CSP `script-src 'sha256-...'` 中恒定命中。
 */
export const HTML_INSPECTOR_PROBE_SOURCE = `(function(){
var scriptEl=document.currentScript;
var V=Math.max(1,Math.floor(Number(scriptEl&&scriptEl.getAttribute("data-v"))||1));
var mode=(scriptEl&&scriptEl.getAttribute("data-mode"))==="inspect"?"inspect":"browse";
var errors=[];
var selectedEl=null;
var editingSpan=null;
var editingTextNode=null;
var editingHost=null;
var editingIndex=-1;
var composing=false;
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
function sidOf(el){var n=Number(el&&el.getAttribute?el.getAttribute("data-binder-sid"):0);return n>0?n:0;}
function selectEl(el){
  if(selectedEl)selectedEl.removeAttribute("data-binder-selected");
  selectedEl=el;
  if(selectedEl)selectedEl.setAttribute("data-binder-selected","1");
}
function textIndexOf(parent,node){
  var idx=0;
  for(var i=0;i<parent.childNodes.length;i++){
    var child=parent.childNodes[i];
    if(child.nodeType===3){ if(child===node)return idx; idx+=1; }
  }
  return -1;
}
function endEditing(commit){
  if(!editingSpan)return;
  var span=editingSpan, host=editingHost, index=editingIndex;
  var original=editingTextNode?String(editingTextNode.nodeValue||""):"";
  var nextText=commit?String(span.textContent==null?"":span.textContent):original;
  if(host&&span.parentNode){
    var replacement=document.createTextNode(nextText);
    span.parentNode.replaceChild(replacement,span);
  }
  editingSpan=null;editingTextNode=null;editingHost=null;editingIndex=-1;composing=false;
  if(commit&&host){
    var sid=sidOf(host);
    if(sid>0)post({type:"binder-html:commit_text",v:V,sid:sid,textNodeIndex:index,text:nextText});
  }
}
document.addEventListener("compositionstart",function(){composing=true;},true);
document.addEventListener("compositionend",function(){composing=false;},true);
document.addEventListener("click",function(e){
  if(mode!=="inspect")return;
  if(editingSpan){
    if(editingSpan.contains(e.target))return;
    endEditing(true);
  }
  var target=e.target&&e.target.closest?e.target.closest("[data-binder-sid]"):null;
  if(!target)return;
  e.preventDefault();
  e.stopPropagation();
  selectEl(target);
  var sid=sidOf(target);
  post({type:"binder-html:select",v:V,sid:sid,tag:target.tagName.toLowerCase(),text:(target.textContent||"").slice(0,240)});
},true);
document.addEventListener("contextmenu",function(e){
  if(mode!=="inspect")return;
  var target=e.target&&e.target.closest?e.target.closest("[data-binder-sid]"):null;
  if(!target)return;
  e.preventDefault();
  e.stopPropagation();
  selectEl(target);
  post({type:"binder-html:context_menu",v:V,sid:sidOf(target),x:Math.round(e.clientX||0),y:Math.round(e.clientY||0)});
},true);
document.addEventListener("dblclick",function(e){
  if(mode!=="inspect")return;
  var target=e.target&&e.target.closest?e.target.closest("[data-binder-sid]"):null;
  if(!target)return;
  e.preventDefault();
  e.stopPropagation();
  if(editingSpan)endEditing(true);
  selectEl(target);
  var textNode=null;
  var sel=window.getSelection?window.getSelection():null;
  var anchor=sel&&sel.anchorNode?sel.anchorNode:null;
  if(anchor&&anchor.nodeType===3&&target.contains(anchor))textNode=anchor;
  if(!textNode){
    for(var i=0;i<target.childNodes.length;i++){
      var child=target.childNodes[i];
      if(child.nodeType===3&&String(child.nodeValue||"").trim().length>0){textNode=child;break;}
    }
  }
  if(!textNode){
    post({type:"binder-html:select",v:V,sid:sidOf(target),tag:target.tagName.toLowerCase(),text:(target.textContent||"").slice(0,240)});
    return;
  }
  var index=textIndexOf(target,textNode);
  var span=document.createElement("span");
  span.setAttribute("contenteditable","true");
  span.setAttribute("data-binder-editing","1");
  span.style.outline="2px solid #0f766e";
  span.style.outlineOffset="2px";
  textNode.parentNode.replaceChild(span,textNode);
  span.appendChild(textNode);
  editingSpan=span;editingTextNode=textNode;editingHost=target;editingIndex=index>=0?index:0;
  try{
    span.focus();
    var range=document.createRange();
    range.selectNodeContents(textNode);
    var selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }catch(_){}
},true);
document.addEventListener("keydown",function(e){
  if(!editingSpan)return;
  if(composing||e.isComposing||e.keyCode===229)return;
  if(e.key==="Escape"){e.preventDefault();endEditing(false);}
  else if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();endEditing(true);}
},true);
document.addEventListener("focusout",function(e){
  if(!editingSpan)return;
  var next=e.relatedTarget;
  if(next&&editingSpan.contains(next))return;
  endEditing(true);
},true);
function collectBrokenAssets(){
  var out=[];
  var nodes=document.querySelectorAll("img");
  for(var i=0;i<nodes.length&&out.length<20;i++){
    var el=nodes[i];
    var reason="";
    if(el.complete&&el.naturalWidth===0)reason="broken_image";
    else if(el.complete&&el.naturalWidth>0&&(el.width===0||el.height===0))reason="zero_size_image";
    if(!reason)continue;
    var host=el.closest?el.closest("[data-binder-sid]"):null;
    out.push({tag:"img",url:String(el.currentSrc||el.src||"").slice(0,220),sid:host?sidOf(host):null,reason:reason});
  }
  return out;
}
function collectOverflow(vw){
  var out=[];
  var nodes=document.querySelectorAll("[data-binder-sid]");
  for(var i=0;i<nodes.length;i++){
    var el=nodes[i];
    var r=el.getBoundingClientRect();
    if(vw>0&&r.right>vw+2){
      out.push({sid:sidOf(el),tag:String(el.tagName||"").toLowerCase(),right:Math.round(r.right),viewportWidth:vw});
      if(out.length>=40)break;
    }
  }
  return out;
}
function collectOverlaps(){
  var out=[];
  var nodes=document.querySelectorAll("[data-binder-sid]");
  var blocks=[];
  for(var i=0;i<nodes.length&&blocks.length<40;i++){
    var el=nodes[i];
    var parent=el.parentElement;
    if(parent&&parent.closest&&parent.closest("[data-binder-sid]"))continue;
    var rect=el.getBoundingClientRect();
    if(rect.width<8||rect.height<8)continue;
    var style=window.getComputedStyle?window.getComputedStyle(el):null;
    if(style&&(style.position==="absolute"||style.position==="fixed"))continue;
    blocks.push({sid:sidOf(el),rect:rect});
  }
  for(var a=0;a<blocks.length&&out.length<20;a++){
    for(var b=a+1;b<blocks.length&&out.length<20;b++){
      var r1=blocks[a].rect,r2=blocks[b].rect;
      var w=Math.min(r1.right,r2.right)-Math.max(r1.left,r2.left);
      var h=Math.min(r1.bottom,r2.bottom)-Math.max(r1.top,r2.top);
      if(w<=0||h<=0)continue;
      var area=w*h;
      var minArea=Math.min(r1.width*r1.height,r2.width*r2.height);
      if(minArea>0&&area/minArea>=0.35){
        out.push({aSid:blocks[a].sid,bSid:blocks[b].sid,overlapRatio:Math.round(area/minArea*100)/100});
      }
    }
  }
  return out;
}
function isEmptyState(){
  var body=document.body;
  if(!body)return false;
  var text=String(body.textContent||"").replace(/\\s+/g,"");
  if(text.length>=20)return false;
  if(body.querySelector("img,svg,canvas,video,table,iframe,input,button"))return false;
  return true;
}
function collectReport(){
  var vw=document.documentElement.clientWidth||window.innerWidth||0;
  var vh=window.innerHeight||document.documentElement.clientHeight||0;
  var nodes=document.querySelectorAll("[data-binder-sid]");
  var overflowNodes=collectOverflow(vw);
  var brokenAssets=collectBrokenAssets();
  var overlapPairs=collectOverlaps();
  var emptyStateDetected=isEmptyState();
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
  var ok=errors.length===0&&overflowNodes.length===0&&brokenAssets.length===0&&overlapPairs.length===0&&assertions.every(function(a){return a.passed;});
  return {
    ok:ok,
    mode:"runtime",
    timestamp:Date.now(),
    errors:errors.slice(),
    runtimeErrors:errors.slice(),
    overflowSids:overflowNodes.map(function(n){return n.sid;}),
    overflowNodes:overflowNodes,
    brokenAssets:brokenAssets,
    overlapPairs:overlapPairs,
    emptyStateDetected:emptyStateDetected,
    assertions:assertions,
    viewport:{width:vw,height:vh},
    viewportWidth:vw,
    scrollHeight:document.documentElement.scrollHeight||0,
    elementCount:nodes.length,
    previewEpoch:V
  };
}
window.addEventListener("message",function(e){
  var d=e.data;
  if(!d)return;
  if(d.type==="binder-html:hot_patch"){
    if(d.v!==V||!d.patch)return;
    var p=d.patch;
    if(p.kind==="set_mode"){
      if(editingSpan)endEditing(true);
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
    }else if(p.kind==="set_text_node"){
      var host=document.querySelector('[data-binder-sid="'+p.sid+'"]');
      if(host){
        var wanted=Number(p.index), seen=0;
        for(var ci=0;ci<host.childNodes.length;ci++){
          var node=host.childNodes[ci];
          if(node.nodeType!==3)continue;
          if(seen===wanted){node.nodeValue=String(p.text==null?"":p.text);break;}
          seen+=1;
        }
      }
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
    }else if(p.kind==="flush_inline_edit"){
      if(editingSpan)endEditing(true);
      post({type:"binder-html:flush_ack",v:V,requestId:p.requestId});
    }else if(p.kind==="run_probe"){
      post({type:"binder-html:probe_report",v:V,requestId:p.requestId,report:collectReport()});
    }else if(p.kind==="capture_frozen_snapshot"){
      if(editingSpan)endEditing(true);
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
    return;
  }
},true);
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
})();`;

const PROBE_HASH_CACHE = new Map<string, string>();

/** 纯 JS SHA-256（无 WebCrypto 依赖，测试/离屏环境同样可用）。 */
function sha256Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLength = bytes.length * 8;
  const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0]! + a) >>> 0; H[1] = (H[1]! + b) >>> 0; H[2] = (H[2]! + c) >>> 0; H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0; H[5] = (H[5]! + f) >>> 0; H[6] = (H[6]! + g) >>> 0; H[7] = (H[7]! + h) >>> 0;
  }
  const digest = new Uint8Array(32);
  const out = new DataView(digest.buffer);
  H.forEach((value, index) => out.setUint32(index * 4, value));
  let binary = "";
  for (let i = 0; i < digest.length; i += 1) binary += String.fromCharCode(digest[i]!);
  return btoa(binary);
}

/**
 * 编辑器探针的稳定 SHA-256（base64）。只从编译期常量计算，绝不从文档提取，
 * 调用方把它交给 `prv.open_html_preview` 的 `probeHash` 以进入 inspect 层。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-QUERY-ED-ED-EDIT-438
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=NoInput | out=InspectorProbeHash | does_not=own_decision
 */
export function getHtmlInspectorProbeHash(): Promise<string> {
  const cached = PROBE_HASH_CACHE.get(HTML_INSPECTOR_PROBE_SOURCE);
  if (cached) return Promise.resolve(cached);
  const digest = sha256Base64(HTML_INSPECTOR_PROBE_SOURCE);
  PROBE_HASH_CACHE.set(HTML_INSPECTOR_PROBE_SOURCE, digest);
  return Promise.resolve(digest);
}

function buildProbeStyleBlock(canvasWidth: HtmlCanvasWidthPreset): string {
  const maxWidth = formatCanvasMaxWidth(canvasWidth);
  return `<style data-binder-probe-style="1">
:root { --binder-canvas-max-width: ${maxWidth}; }
html[data-binder-mode="inspect"] [data-binder-sid]:hover { outline: 1px dashed #2563eb !important; outline-offset: 1px; cursor: pointer; }
html[data-binder-mode="inspect"] [data-binder-selected="1"] { outline: 2px solid #2563eb !important; outline-offset: 2px; }
html[data-binder-mode="inspect"] [data-binder-editing="1"] { background: rgba(15, 118, 110, 0.06); }
@media print {
  [data-binder-sid] { outline: none !important; }
  [data-binder-probe-ui="1"] { display: none !important; }
}
</style>`;
}

function buildProbeScriptBlock(version: number, mode: HtmlCanvasInteractionMode): string {
  const safeMode = mode === "inspect" ? "inspect" : "browse";
  const v = Math.max(1, Math.floor(version));
  return `<script data-binder-probe="1" data-v="${v}" data-mode="${safeMode}">${HTML_INSPECTOR_PROBE_SOURCE}</script>`;
}

/**
 * 仅针对内存预览拷贝注入临时 `data-binder-sid` 与版本化探针，
 * 绝不修改真值源码；探针脚本恒注入，由后端 `probeHash` 白名单进入 inspect 层。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-472
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndParseMap | out=InjectedPreviewSource | effect=dom | does_not=own_db_truth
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

function emptyProbeReport(mode: "runtime" | "static", source = ""): HtmlProbeReportV2 {
  return {
    ok: false,
    mode,
    timestamp: Date.now(),
    errors: [],
    runtimeErrors: [],
    overflowSids: [],
    overflowNodes: [],
    brokenAssets: [],
    overlapPairs: [],
    emptyStateDetected: false,
    assertions: [],
    viewport: { width: 0, height: 0 },
    viewportWidth: 0,
    scrollHeight: 0,
    elementCount: 0,
    previewEpoch: 0,
    sourceHash: source || undefined,
  };
}

/**
 * 严格白名单与版本围栏校验来自沙箱 `iframe` 的 `postMessage`，
 * 丢弃版本不匹配、结构残缺或非白名单类型的消息（A-SYS-I-P-07 §2）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-322
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawProbeMessage | out=ParsedProbeReport | does_not=own_decision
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
    case "binder-html:context_menu": {
      if (typeof obj.sid !== "number" || obj.sid <= 0) return null;
      if (typeof obj.x !== "number" || typeof obj.y !== "number") return null;
      return { type: "binder-html:context_menu", v: obj.v, sid: obj.sid, x: obj.x, y: obj.y };
    }
    case "binder-html:commit_text": {
      if (typeof obj.sid !== "number" || obj.sid <= 0 || typeof obj.text !== "string") return null;
      const textNodeIndex =
        typeof obj.textNodeIndex === "number" && Number.isInteger(obj.textNodeIndex) && obj.textNodeIndex >= 0
          ? obj.textNodeIndex
          : undefined;
      return {
        type: "binder-html:commit_text",
        v: obj.v,
        sid: obj.sid,
        text: obj.text,
        ...(textNodeIndex === undefined ? {} : { textNodeIndex }),
      };
    }
    case "binder-html:flush_ack":
      return {
        type: "binder-html:flush_ack",
        v: obj.v,
        ...(typeof obj.requestId === "string" ? { requestId: obj.requestId } : {}),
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
            .map((e) => {
              const kind: HtmlRuntimeProbeError["kind"] =
                e.kind === "unhandledrejection" || e.kind === "console_error" ? e.kind : "error";
              return {
                kind,
                message: String(e.message ?? ""),
                ...(typeof e.line === "number" ? { line: e.line } : {}),
                ...(typeof e.col === "number" ? { col: e.col } : {}),
              };
            })
            .slice(0, MAX_REPORT_ERRORS)
        : [];
      const overflowNodes: HtmlProbeOverflowNode[] = Array.isArray(rep.overflowNodes)
        ? rep.overflowNodes
            .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object"))
            .map((n) => ({
              sid: typeof n.sid === "number" ? n.sid : 0,
              tag: String(n.tag ?? ""),
              right: typeof n.right === "number" ? n.right : 0,
              viewportWidth: typeof n.viewportWidth === "number" ? n.viewportWidth : 0,
            }))
            .slice(0, MAX_OVERFLOW_NODES)
        : [];
      const brokenAssets: HtmlProbeBrokenAsset[] = Array.isArray(rep.brokenAssets)
        ? rep.brokenAssets
            .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object"))
            .map((n) => {
              const reason: HtmlProbeBrokenAsset["reason"] =
                n.reason === "zero_size_image" ? "zero_size_image" : "broken_image";
              return {
                tag: String(n.tag ?? "img"),
                url: String(n.url ?? "").slice(0, 220),
                sid: typeof n.sid === "number" ? n.sid : null,
                reason,
              };
            })
            .slice(0, MAX_BROKEN_ASSETS)
        : [];
      const overlapPairs: HtmlProbeOverlapPair[] = Array.isArray(rep.overlapPairs)
        ? rep.overlapPairs
            .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object"))
            .map((n) => ({
              aSid: typeof n.aSid === "number" ? n.aSid : 0,
              bSid: typeof n.bSid === "number" ? n.bSid : 0,
              overlapRatio: typeof n.overlapRatio === "number" ? n.overlapRatio : 0,
            }))
            .slice(0, MAX_OVERLAP_PAIRS)
        : [];
      const viewport = (rep.viewport ?? {}) as Record<string, unknown>;
      return {
        type: "binder-html:probe_report",
        v: obj.v,
        report: {
          ok: rep.ok,
          mode: rep.mode === "static" ? "static" : "runtime",
          timestamp: typeof rep.timestamp === "number" ? rep.timestamp : Date.now(),
          errors,
          runtimeErrors: errors,
          overflowSids: Array.isArray(rep.overflowSids)
            ? rep.overflowSids.filter((n): n is number => typeof n === "number" && n > 0)
            : overflowNodes.map((n) => n.sid),
          overflowNodes,
          brokenAssets,
          overlapPairs,
          emptyStateDetected: Boolean(rep.emptyStateDetected),
          assertions: Array.isArray(rep.assertions)
            ? rep.assertions
                .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
                .map((a) => ({
                  name: String(a.name ?? ""),
                  passed: Boolean(a.passed),
                  ...(typeof a.detail === "string" ? { detail: a.detail } : {}),
                }))
            : [],
          viewport: {
            width: typeof viewport.width === "number" ? viewport.width : 0,
            height: typeof viewport.height === "number" ? viewport.height : 0,
          },
          viewportWidth: typeof rep.viewportWidth === "number" ? rep.viewportWidth : 0,
          scrollHeight: typeof rep.scrollHeight === "number" ? rep.scrollHeight : 0,
          elementCount: typeof rep.elementCount === "number" ? rep.elementCount : 0,
          previewEpoch: typeof rep.previewEpoch === "number" ? rep.previewEpoch : obj.v,
        },
        ...(typeof obj.requestId === "string" ? { requestId: obj.requestId } : {}),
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-323
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=VersionAndHotPatchCommand | out=HotPatchEnvelope | does_not=own_decision
 */
export function buildHotPatchEnvelope(version: number, patch: HtmlHotPatchCommand) {
  return {
    type: "binder-html:hot_patch" as const,
    v: version,
    patch,
  };
}

/** 在未授信静态安全态或无活跃 `iframe` 时提供确定性静态健康体检报告。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-324
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceAndParseMap | out=StaticProbeReport | does_not=own_decision
 */
export function buildStaticProbeReport(
  source: string,
  parseMap: HtmlParseMap,
  canvasWidth: HtmlCanvasWidthPreset,
): HtmlProbeReportV2 {
  const integrity = inspectHtmlSourceIntegrity(source);
  const errors: HtmlRuntimeProbeError[] = [];
  if (integrity.truncated) {
    errors.push({
      kind: "error",
      message: "HTML 缺少 </html> 闭合标签（文件可能被截断）",
    });
  }
  const report = emptyProbeReport("static", source);
  return {
    ...report,
    ok: errors.length === 0,
    errors,
    runtimeErrors: errors,
    viewportWidth: canvasWidth === "full" ? 0 : canvasWidth === "a4" ? 794 : canvasWidth,
    elementCount: parseMap.elements.length,
  };
}

/**
 * 生成确定性的定宽定格打印 HTML 快照：
 * 1. 剥离所有 `<script>`、临时 `data-binder-sid` 与编辑态覆盖样式；
 * 2. 强制暂停 CSS 动画与过渡（定格当前帧）并按当前版心宽度约束 `@media print` 防止横向截断。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-325
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceAndPrintOptions | out=FrozenPrintHtml | does_not=own_decision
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

export interface HtmlSnapshotPngResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}

/**
 * ED-HTML-3-1：把冻结 HTML 快照栅格化为 PNG dataURL（SVG foreignObject → canvas）。
 * 供 SYS `ui_capture_visual` 穿透 cross-origin iframe；环境不支持时返回显式错误。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-API-ED-ED-EDIT-361
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndCaptureOptions | out=PngDataUrl | does_not=own_decision
 */
export async function renderHtmlSnapshotToPngDataUrl(
  html: string,
  options?: { maxWidth?: number; maxHeight?: number },
): Promise<HtmlSnapshotPngResult> {
  try {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      return { ok: false, error: "PNG_UNSUPPORTED_ENV" };
    }
    const maxWidth = Math.max(320, Math.min(4096, options?.maxWidth ?? 1280));
    const maxHeight = Math.max(200, Math.min(8192, options?.maxHeight ?? 4096));
    const doc = new DOMParser().parseFromString(html, "text/html");
    const styles = Array.from(doc.querySelectorAll("style"))
      .map((node) => node.outerHTML)
      .join("\n");
    const body = doc.body?.innerHTML ?? "";
    const xhtml = `<div xmlns="http://www.w3.org/1999/xhtml">${styles}<div>${body}</div></div>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxWidth}" height="${maxHeight}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
    const image = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
    if (!loaded) return { ok: false, error: "PNG_RENDER_FAILED" };
    const ratio = image.height / Math.max(1, image.width);
    const width = maxWidth;
    const height = Math.max(1, Math.min(maxHeight, Math.round(width * ratio)));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return { ok: false, error: "PNG_CANVAS_UNAVAILABLE" };
    context.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    if (!dataUrl.startsWith("data:image/png")) return { ok: false, error: "PNG_RENDER_FAILED" };
    return { ok: true, dataUrl, width, height };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
