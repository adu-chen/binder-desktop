//! HTML 离线交互包裹层（M3）：把渲染好的 SVG 包成自包含片段。
//!
//! 片段内联 `<style>` 与一段无依赖脚本，提供：
//! - 悬浮 tooltip（国家名 + 数值）
//! - 滚轮/按钮缩放、拖拽平移、双击复位
//! - 点击图例按分级筛选
//!
//! 不访问网络、不依赖第三方库；脚本通过 `document.currentScript` 绑定自身 figure，
//! 同一 HTML 中可安全放置多张地图。

/// 把地图 SVG 包成可内联的 HTML 片段。
pub fn wrap(svg: &str, caption: Option<&str>) -> String {
    let caption_html = caption
        .map(|value| format!("<figcaption>{}</figcaption>", escape_text(value)))
        .unwrap_or_default();
    let mut out = String::with_capacity(svg.len() + 6_000);
    out.push_str(
        r#"<figure class="binder-map" style="position:relative;margin:18px 0;font-family:PingFang SC,Noto Sans SC,Microsoft YaHei,Helvetica,Arial,sans-serif;">"#,
    );
    out.push_str(
        r#"<div class="binder-map-toolbar" style="position:absolute;right:10px;top:10px;z-index:3;display:flex;gap:4px;align-items:center;"><button type="button" data-map-act="in" aria-label="放大">＋</button><button type="button" data-map-act="out" aria-label="缩小">－</button><button type="button" data-map-act="reset" aria-label="复位">⟲</button><span class="binder-map-tip" style="position:absolute;right:0;top:28px;display:none;max-width:240px;padding:4px 8px;border-radius:6px;background:#0f172a;color:#fff;font-size:12px;line-height:1.4;white-space:nowrap;pointer-events:none;"></span></div>"#,
    );
    out.push_str(svg);
    out.push_str(&caption_html);
    out.push_str(
        r#"<style>
.binder-map > svg { width:100%; height:auto; display:block; touch-action:none; }
.binder-map > svg path[data-country] { transition:opacity .15s ease; }
.binder-map button { width:26px; height:26px; border:1px solid #cbd5e1; border-radius:6px; background:#fff; color:#334155; font-size:14px; line-height:1; cursor:pointer; }
.binder-map button:hover { background:#f1f5f9; }
.binder-map figcaption { margin-top:6px; font-size:12px; color:#64748b; }
</style>"#,
    );
    out.push_str(
        r##"<script>
(function () {
  var fig = document.currentScript && document.currentScript.closest(".binder-map");
  if (!fig) return;
  var svg = fig.querySelector("svg");
  if (!svg) return;
  var box = svg.getAttribute("viewBox");
  if (!box) return;
  var initial = box.split(/[\s,]+/).map(Number);
  var state = { x: initial[0], y: initial[1], w: initial[2], h: initial[3] };
  var dragging = null;
  var hidden = {};
  function apply() {
    svg.setAttribute("viewBox", [state.x, state.y, state.w, state.h].join(" "));
  }
  function zoomAt(factor, cx, cy) {
    var nw = Math.min(initial[2] * 6, Math.max(initial[2] * 0.2, state.w / factor));
    var nh = nw * (state.h / state.w);
    var rx = (cx - state.x) / state.w;
    var ry = (cy - state.y) / state.h;
    state.x = cx - rx * nw;
    state.y = cy - ry * nh;
    state.w = nw;
    state.h = nh;
    apply();
  }
  function reset() { state = { x: initial[0], y: initial[1], w: initial[2], h: initial[3] }; apply(); }
  function localPoint(evt) {
    var rect = svg.getBoundingClientRect();
    var nx = (evt.clientX - rect.left) / Math.max(1, rect.width);
    var ny = (evt.clientY - rect.top) / Math.max(1, rect.height);
    return { x: state.x + nx * state.w, y: state.y + ny * state.h };
  }
  var tip = fig.querySelector(".binder-map-tip");
  svg.addEventListener("mousemove", function (evt) {
    var path = evt.target && evt.target.closest ? evt.target.closest("path[data-country]") : null;
    if (!path) { if (tip) tip.style.display = "none"; return; }
    if (dragging) return;
    if (tip) {
      var name = path.getAttribute("data-name") || "";
      var value = path.getAttribute("data-value") || "";
      tip.textContent = value ? name + " · " + value : name;
      tip.style.display = "block";
      var figRect = fig.getBoundingClientRect();
      tip.style.left = Math.max(8, evt.clientX - figRect.left + 12) + "px";
      tip.style.top = Math.max(8, evt.clientY - figRect.top + 12) + "px";
      tip.style.right = "auto";
    }
  });
  svg.addEventListener("mouseleave", function () { if (tip) tip.style.display = "none"; });
  svg.addEventListener("wheel", function (evt) {
    evt.preventDefault();
    var p = localPoint(evt);
    zoomAt(evt.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y);
  }, { passive: false });
  svg.addEventListener("mousedown", function (evt) {
    dragging = { sx: evt.clientX, sy: evt.clientY, x: state.x, y: state.y };
    svg.style.cursor = "grabbing";
  });
  window.addEventListener("mousemove", function (evt) {
    if (!dragging) return;
    var rect = svg.getBoundingClientRect();
    var kx = state.w / Math.max(1, rect.width);
    var ky = state.h / Math.max(1, rect.height);
    state.x = dragging.x - (evt.clientX - dragging.sx) * kx;
    state.y = dragging.y - (evt.clientY - dragging.sy) * ky;
    apply();
  });
  window.addEventListener("mouseup", function () { dragging = null; svg.style.cursor = ""; });
  svg.addEventListener("dblclick", reset);
  fig.querySelectorAll("[data-map-act]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var act = btn.getAttribute("data-map-act");
      if (act === "reset") reset();
      else zoomAt(act === "in" ? 1.4 : 1 / 1.4, state.x + state.w / 2, state.y + state.h / 2);
    });
  });
  fig.querySelectorAll(".binder-map-legend-row").forEach(function (row) {
    row.addEventListener("click", function () {
      var bucket = row.getAttribute("data-bucket");
      hidden[bucket] = !hidden[bucket];
      row.style.opacity = hidden[bucket] ? "0.35" : "1";
      svg.querySelectorAll('path[data-country][data-bucket="' + bucket + '"]').forEach(function (path) {
        path.style.opacity = hidden[bucket] ? "0.12" : "1";
      });
    });
  });
})();
</script>"##,
    );
    out.push_str("</figure>");
    out
}

fn escape_text(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::map::data;
    use crate::map::render;
    use crate::map::spec::{MapSpec, Resolution};
    use serde_json::json;

    // covers: BR-AG-DATA-021
    #[test]
    fn wraps_map_into_self_contained_interactive_fragment() {
        let spec = MapSpec::parse(&json!({
            "scope": "europe",
            "values": {"Germany": 3.0, "France": 2.0, "Italy": 1.0},
            "title": "交互示例"
        }))
        .unwrap();
        let output = render::build(&spec, data::countries(Resolution::R50)).unwrap();
        let html = wrap(&output.svg, Some("数据来源：Natural Earth"));
        assert!(html.starts_with("<figure"));
        assert!(html.contains("<script>"));
        assert!(html.contains("data-map-act"));
        assert!(html.contains("data-country"));
        assert!(html.contains("binder-map-legend-row"));
        assert!(html.contains("数据来源：Natural Earth"));
        // 仅允许 SVG 命名空间，不引入任何外部脚本/资源。
        assert!(!html.contains("<script src="));
        assert!(!html.contains("href=\"http"));
        assert!(!html.contains("src=\"http"));
    }
}
