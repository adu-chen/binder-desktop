/**
 * 离线出版级地理矢量地图渲染器（`object.insert_visual(kind="geoMap")`）：
 * - 基于 Natural Earth 110m 公共领域 TopoJSON（`world-atlas/countries-110m.json`，177 国真实海岸线）
 * - 内置纯数学 Natural Earth 伪圆柱投影 + 跨日界线防拉丝切分（零第三方运行时重依赖）
 * - 支持全球/大洲/中国视口、中英文/ISO-2 国家高亮、城市锚点标牌、经纬网、图例与主题色联动
 */

import worldAtlasRaw from "world-atlas/countries-110m.json";

export type GeoMapScope =
  | "world"
  | "asia"
  | "europe"
  | "north_america"
  | "south_america"
  | "africa"
  | "oceania"
  | "china";

export interface GeoMapMarker {
  name: string;
  lon: number;
  lat: number;
  color?: string;
}

export interface GeoMapLegendItem {
  label: string;
  color: string;
}

export interface GeoMapSpec {
  scope?: GeoMapScope;
  title?: string;
  subtitle?: string;
  highlight?: string[] | Record<string, string>;
  markers?: GeoMapMarker[];
  themeColor?: string;
  landColor?: string;
  oceanColor?: string;
  borderColor?: string;
  highlightColor?: string;
  showGraticule?: boolean;
  showLabels?: boolean;
  legend?: GeoMapLegendItem[];
  includeAntarctica?: boolean;
}

interface TopoGeometry {
  type: "Polygon" | "MultiPolygon";
  id?: string | number;
  properties?: { name?: string };
  arcs: number[][] | number[][][];
}

interface TopoAtlas {
  type: "Topology";
  transform: { scale: [number, number]; translate: [number, number] };
  arcs: Array<Array<[number, number]>>;
  objects: {
    countries: { type: "GeometryCollection"; geometries: TopoGeometry[] };
  };
}

const WORLD_ATLAS = worldAtlasRaw as unknown as TopoAtlas;

/** 常见国家/地区 中英文与 ISO-2 → ISO-3166 numeric 映射（覆盖高频商业/报告/教学场景）。 */
const COUNTRY_ALIAS_TO_ISO_NUM: Record<string, string> = {
  cn: "156", china: "156", "中国": "156",
  us: "840", usa: "840", "united states": "840", "united states of america": "840", "美国": "840",
  gb: "826", uk: "826", "united kingdom": "826", "英国": "826",
  fr: "250", france: "250", "法国": "250",
  de: "276", germany: "276", "德国": "276",
  jp: "392", japan: "392", "日本": "392",
  kr: "410", "south korea": "410", "韩国": "410",
  in: "356", india: "356", "印度": "356",
  ru: "643", russia: "643", "俄罗斯": "643",
  br: "076", brazil: "076", "巴西": "076",
  au: "036", australia: "036", "澳大利亚": "036", "澳洲": "036",
  ca: "124", canada: "124", "加拿大": "124",
  it: "380", italy: "380", "意大利": "380",
  es: "724", spain: "724", "西班牙": "724",
  mx: "484", mexico: "484", "墨西哥": "484",
  id: "360", indonesia: "360", "印度尼西亚": "360", "印尼": "360",
  sa: "682", "saudi arabia": "682", "沙特": "682", "沙特阿拉伯": "682",
  za: "710", "south africa": "710", "南非": "710",
  eg: "818", egypt: "818", "埃及": "818",
  ng: "566", nigeria: "566", "尼日利亚": "566",
  ar: "032", argentina: "032", "阿根廷": "032",
  cl: "152", chile: "152", "智利": "152",
  vn: "704", vietnam: "704", "越南": "704",
  th: "764", thailand: "764", "泰国": "764",
  my: "458", malaysia: "458", "马来西亚": "458",
  ph: "608", philippines: "608", "菲律宾": "608",
  tr: "792", turkey: "792", "土耳其": "792",
  pl: "616", poland: "616", "波兰": "616",
  nl: "528", netherlands: "528", "荷兰": "528",
  se: "752", sweden: "752", "瑞典": "752",
  ch: "756", switzerland: "756", "瑞士": "756",
  nz: "554", "new zealand": "554", "新西兰": "554",
  ae: "784", uae: "784", "阿联酋": "784",
  tw: "158", taiwan: "158", "台湾": "158",
};

const SCOPE_BOUNDS: Record<GeoMapScope, { minLon: number; maxLon: number; minLat: number; maxLat: number }> = {
  world: { minLon: -180, maxLon: 180, minLat: -58, maxLat: 82 },
  asia: { minLon: 42, maxLon: 152, minLat: -12, maxLat: 62 },
  europe: { minLon: -14, maxLon: 48, minLat: 34, maxLat: 72 },
  north_america: { minLon: -168, maxLon: -50, minLat: 10, maxLat: 74 },
  south_america: { minLon: -86, maxLon: -32, minLat: -56, maxLat: 14 },
  africa: { minLon: -22, maxLon: 56, minLat: -38, maxLat: 38 },
  oceania: { minLon: 108, maxLon: 180, minLat: -48, maxLat: 5 },
  china: { minLon: 72, maxLon: 136, minLat: 17, maxLat: 55 },
};

const CONTINENT_LABELS: ReadonlyArray<{ name: string; lon: number; lat: number }> = [
  { name: "北美洲", lon: -102, lat: 44 },
  { name: "南美洲", lon: -60, lat: -15 },
  { name: "欧洲", lon: 16, lat: 52 },
  { name: "非洲", lon: 20, lat: 5 },
  { name: "亚洲", lon: 94, lat: 42 },
  { name: "大洋洲", lon: 134, lat: -25 },
];

/** Natural Earth 伪圆柱投影（Tom Patterson 标准多项式系数）。 */
function projectNaturalEarth(lonDeg: number, latDeg: number): [number, number] {
  const lam = (lonDeg * Math.PI) / 180;
  const phi = (Math.max(-89.9, Math.min(89.9, latDeg)) * Math.PI) / 180;
  const phi2 = phi * phi;
  const phi4 = phi2 * phi2;
  const x = lam * (0.8707 - 0.131979 * phi2 + phi4 * (-0.013791 + phi2 * (0.003971 - 0.001529 * phi2)));
  const y = phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4)));
  return [x, -y];
}

let decodedArcsCache: Array<Array<[number, number]>> | null = null;

function getDecodedArcs(): Array<Array<[number, number]>> {
  if (decodedArcsCache) return decodedArcsCache;
  const [sx, sy] = WORLD_ATLAS.transform.scale;
  const [tx, ty] = WORLD_ATLAS.transform.translate;
  decodedArcsCache = WORLD_ATLAS.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * sx + tx, y * sy + ty] as [number, number];
    });
  });
  return decodedArcsCache;
}

function decodeRing(arcIndices: number[]): Array<[number, number]> {
  const allArcs = getDecodedArcs();
  const pts: Array<[number, number]> = [];
  for (const idx of arcIndices) {
    const rev = idx < 0;
    const raw = allArcs[rev ? ~idx : idx];
    if (!raw) continue;
    const seq = rev ? [...raw].reverse() : raw;
    for (let i = 0; i < seq.length; i += 1) {
      if (pts.length > 0 && i === 0) continue;
      pts.push(seq[i]);
    }
  }
  return pts;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeColor(color: unknown, fallback: string): string {
  if (typeof color !== "string") return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed) || /^rgba?\([0-9.,%\s]+\)$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

const CONTINENT_ISO_NUMS: Record<string, readonly string[]> = {
  africa: [
    "012", "024", "072", "108", "120", "140", "148", "178", "180", "204", "226", "231", "232",
    "262", "266", "270", "288", "324", "384", "404", "426", "430", "434", "450", "454", "466",
    "478", "504", "508", "516", "562", "566", "624", "646", "686", "694", "706", "710", "716",
    "728", "729", "732", "748", "768", "788", "800", "818", "834", "854", "894",
  ],
  europe: [
    "008", "040", "056", "070", "100", "112", "191", "203", "208", "233", "246", "250", "276",
    "300", "348", "352", "372", "380", "428", "440", "442", "498", "499", "528", "578", "616",
    "620", "642", "643", "688", "703", "705", "724", "752", "756", "804", "807", "826",
  ],
  asia: [
    "004", "031", "050", "051", "096", "104", "116", "144", "156", "158", "196", "268", "356",
    "360", "364", "368", "376", "392", "398", "400", "408", "410", "414", "417", "418", "422",
    "458", "496", "512", "524", "586", "608", "626", "634", "682", "704", "760", "762", "764",
    "784", "792", "795", "860", "887",
  ],
  north_america: [
    "044", "084", "124", "188", "192", "214", "222", "304", "320", "332", "340", "388", "484",
    "558", "591", "630", "780", "840",
  ],
  south_america: [
    "032", "068", "076", "152", "170", "218", "238", "328", "600", "604", "740", "858", "862",
  ],
  oceania: ["036", "090", "242", "540", "548", "554", "598"],
};

const CONTINENT_ALIAS_TO_KEY: Record<string, string> = {
  africa: "africa", "非洲": "africa",
  europe: "europe", "欧洲": "europe",
  asia: "asia", "亚洲": "asia",
  north_america: "north_america", "north america": "north_america", "北美洲": "north_america", "北美": "north_america",
  south_america: "south_america", "south america": "south_america", "南美洲": "south_america", "南美": "south_america",
  oceania: "oceania", "大洋洲": "oceania",
};

let validAtlasKeysCache: Set<string> | null = null;
function getValidAtlasKeys(): Set<string> {
  if (validAtlasKeysCache) return validAtlasKeysCache;
  const set = new Set<string>();
  for (const geom of WORLD_ATLAS.objects.countries.geometries) {
    if (geom.id !== undefined) set.add(String(geom.id).padStart(3, "0"));
    if (geom.properties?.name) set.add(geom.properties.name.toLowerCase());
  }
  validAtlasKeysCache = set;
  return set;
}

function normalizeCountryKey(raw: string): string {
  const k = raw.trim().toLowerCase();
  if (COUNTRY_ALIAS_TO_ISO_NUM[k]) return COUNTRY_ALIAS_TO_ISO_NUM[k];
  if (/^\d{1,3}$/.test(k)) return k.padStart(3, "0");
  return k;
}

function resolveHighlightKeys(raw: string): string[] {
  const k = raw.trim().toLowerCase();
  const continentKey = CONTINENT_ALIAS_TO_KEY[k];
  if (continentKey && CONTINENT_ISO_NUMS[continentKey]) {
    return [...CONTINENT_ISO_NUMS[continentKey]];
  }
  const normalized = normalizeCountryKey(raw);
  return getValidAtlasKeys().has(normalized) ? [normalized] : [];
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-433
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawGeoMapSpec | out=NormalizedGeoMapSpec | does_not=own_decision
 */
export function normalizeGeoMapSpec(rawSpec: unknown): { ok: true; spec: GeoMapSpec } | { ok: false; message: string } {
  if (rawSpec === null || rawSpec === undefined) {
    return { ok: true, spec: { scope: "world" } };
  }
  let obj: Record<string, unknown>;
  if (typeof rawSpec === "string") {
    const trimmed = rawSpec.trim();
    if (!trimmed) return { ok: true, spec: { scope: "world" } };
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, message: "geoMap spec 必须是 JSON 对象或区域关键词（如 world / china / asia）" };
        }
        obj = parsed as Record<string, unknown>;
      } catch (e) {
        return { ok: false, message: `geoMap JSON 解析失败: ${(e as Error)?.message ?? String(e)}` };
      }
    } else {
      const lower = trimmed.toLowerCase();
      if (lower in SCOPE_BOUNDS) {
        return { ok: true, spec: { scope: lower as GeoMapScope } };
      }
      return { ok: true, spec: { scope: "world", title: trimmed } };
    }
  } else if (typeof rawSpec === "object" && !Array.isArray(rawSpec)) {
    obj = rawSpec as Record<string, unknown>;
  } else {
    return { ok: false, message: "geoMap spec 必须为对象或区域字符串" };
  }

  const rawScope = typeof obj.scope === "string" ? obj.scope.trim().toLowerCase() : "world";
  const scope: GeoMapScope = rawScope in SCOPE_BOUNDS ? (rawScope as GeoMapScope) : "world";
  const highlight = Array.isArray(obj.highlight)
    ? obj.highlight.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : obj.highlight && typeof obj.highlight === "object"
      ? (obj.highlight as Record<string, string>)
      : undefined;
  if (highlight) {
    const keys = Array.isArray(highlight) ? highlight : Object.keys(highlight);
    const unknown = keys.filter((k) => resolveHighlightKeys(k).length === 0);
    if (unknown.length > 0) {
      return {
        ok: false,
        message: `geoMap highlight 包含无法识别的区域或国家：${unknown.slice(0, 6).join("、")}（支持大洲名如 africa/非洲、ISO 国家代码或中英文国名）`,
      };
    }
  }
  return {
    ok: true,
    spec: {
      scope,
      title: typeof obj.title === "string" ? obj.title.trim() : undefined,
      subtitle: typeof obj.subtitle === "string" ? obj.subtitle.trim() : undefined,
      highlight,
      markers: Array.isArray(obj.markers)
        ? obj.markers
            .filter(
              (m): m is GeoMapMarker =>
                Boolean(m && typeof m === "object" && typeof (m as GeoMapMarker).name === "string"
                  && Number.isFinite(Number((m as GeoMapMarker).lon))
                  && Number.isFinite(Number((m as GeoMapMarker).lat))),
            )
            .map((m) => ({
              name: String(m.name).trim(),
              lon: Number(m.lon),
              lat: Number(m.lat),
              color: typeof m.color === "string" ? m.color : undefined,
            }))
        : undefined,
      themeColor: typeof obj.themeColor === "string" ? obj.themeColor : undefined,
      landColor: typeof obj.landColor === "string" ? obj.landColor : undefined,
      oceanColor: typeof obj.oceanColor === "string" ? obj.oceanColor : undefined,
      borderColor: typeof obj.borderColor === "string" ? obj.borderColor : undefined,
      highlightColor: typeof obj.highlightColor === "string" ? obj.highlightColor : undefined,
      showGraticule: obj.showGraticule !== false,
      showLabels: obj.showLabels !== false,
      legend: Array.isArray(obj.legend)
        ? obj.legend.filter(
            (l): l is GeoMapLegendItem =>
              Boolean(l && typeof l === "object" && typeof (l as GeoMapLegendItem).label === "string" && typeof (l as GeoMapLegendItem).color === "string"),
          )
        : undefined,
      includeAntarctica: Boolean(obj.includeAntarctica),
    },
  };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-001-RB-ED-ED-EDIT-155, BR-AG-DATA-018-RB-ED-ED-EDIT-155
 * type:     RB
 * chain:    ED-EDIT, AG-TOOL
 * rules:    BR-ED-DATA-001, BR-AG-DATA-018
 * term_ref: TERM-ED-019
 * boundary: in=GeoMapSpecAndTargetWidthPx | out=PublicationGradeNaturalEarthSvgString | does_not=fetch_network_or_mutate_dom
 */
export function buildGeoMapSvg(
  spec: GeoMapSpec,
  width = 600,
): { svg: string; width: number; height: number } {
  const scope = spec.scope ?? "world";
  const bounds = { ...SCOPE_BOUNDS[scope] };
  if (scope === "world" && spec.includeAntarctica) {
    bounds.minLat = -85;
  }

  const themeColor = sanitizeColor(spec.themeColor, "#0F4761");
  const landColor = sanitizeColor(spec.landColor, "#D6E0EA");
  const oceanColor = sanitizeColor(spec.oceanColor, "#F5F8FB");
  const borderColor = sanitizeColor(spec.borderColor, "#FFFFFF");
  const highlightDefault = sanitizeColor(spec.highlightColor, themeColor);

  const highlightMap = new Map<string, string>();
  if (Array.isArray(spec.highlight)) {
    for (const item of spec.highlight) {
      for (const key of resolveHighlightKeys(item)) {
        highlightMap.set(key, highlightDefault);
      }
    }
  } else if (spec.highlight && typeof spec.highlight === "object") {
    for (const [k, v] of Object.entries(spec.highlight)) {
      const color = sanitizeColor(v, highlightDefault);
      for (const key of resolveHighlightKeys(k)) {
        highlightMap.set(key, color);
      }
    }
  }

  // 计算投影视口边界
  const sampleCorners: Array<[number, number]> = [];
  for (let lon = bounds.minLon; lon <= bounds.maxLon; lon += (bounds.maxLon - bounds.minLon) / 8) {
    sampleCorners.push(projectNaturalEarth(lon, bounds.minLat));
    sampleCorners.push(projectNaturalEarth(lon, bounds.maxLat));
  }
  for (let lat = bounds.minLat; lat <= bounds.maxLat; lat += (bounds.maxLat - bounds.minLat) / 8) {
    sampleCorners.push(projectNaturalEarth(bounds.minLon, lat));
    sampleCorners.push(projectNaturalEarth(bounds.maxLon, lat));
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [px, py] of sampleCorners) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  const titleHeight = spec.title ? (spec.subtitle ? 42 : 28) : 0;
  const legendHeight = spec.legend?.length ? 26 : 0;
  const padX = 14;
  const padY = 10;
  const mapWidth = Math.max(240, width - padX * 2);
  const aspect = Math.max(0.42, Math.min(0.85, (maxY - minY) / Math.max(0.01, maxX - minX)));
  const mapHeight = Math.round(mapWidth * aspect);
  const totalHeight = titleHeight + mapHeight + legendHeight + padY * 2;

  const scale = Math.min(mapWidth / Math.max(0.01, maxX - minX), mapHeight / Math.max(0.01, maxY - minY));
  const offsetX = padX + (mapWidth - (maxX - minX) * scale) / 2 - minX * scale;
  const offsetY = padY + titleHeight + (mapHeight - (maxY - minY) * scale) / 2 - minY * scale;

  const toSvg = (lon: number, lat: number): [number, number] => {
    const [px, py] = projectNaturalEarth(lon, lat);
    return [+(px * scale + offsetX).toFixed(2), +(py * scale + offsetY).toFixed(2)];
  };

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalHeight}" viewBox="0 0 ${width} ${totalHeight}">`,
  );
  parts.push(
    `<defs><clipPath id="geo-clip"><rect x="${padX}" y="${padY + titleHeight}" width="${mapWidth}" height="${mapHeight}" rx="6"/></clipPath></defs>`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${totalHeight}" fill="#FFFFFF" rx="6"/>`);
  parts.push(
    `<rect x="${padX}" y="${padY + titleHeight}" width="${mapWidth}" height="${mapHeight}" fill="${oceanColor}" stroke="#CBD5E1" stroke-width="0.9" rx="6"/>`,
  );

  if (spec.title) {
    parts.push(
      `<text x="${width / 2}" y="${padY + 17}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="13.5" font-weight="600" fill="#0F172A">${escapeXml(spec.title)}</text>`,
    );
    if (spec.subtitle) {
      parts.push(
        `<text x="${width / 2}" y="${padY + 33}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="10" fill="#64748B">${escapeXml(spec.subtitle)}</text>`,
      );
    }
  }

  parts.push(`<g clip-path="url(#geo-clip)">`);

  // 经纬网
  if (spec.showGraticule !== false) {
    const lonStep = scope === "world" ? 30 : 15;
    const latStep = scope === "world" ? 30 : 15;
    for (let lon = -180; lon <= 180; lon += lonStep) {
      if (lon < bounds.minLon - lonStep || lon > bounds.maxLon + lonStep) continue;
      const segs: string[] = [];
      for (let lat = bounds.minLat; lat <= bounds.maxLat; lat += 4) {
        const [x, y] = toSvg(lon, lat);
        segs.push(`${segs.length === 0 ? "M" : "L"}${x},${y}`);
      }
      const isPrime = lon === 0;
      parts.push(
        `<path d="${segs.join(" ")}" fill="none" stroke="${isPrime ? "#94A3B8" : "#DCE4EE"}" stroke-width="${isPrime ? 0.75 : 0.5}" ${isPrime ? 'stroke-dasharray="3,3"' : ""}/>`,
      );
    }
    for (let lat = -60; lat <= 80; lat += latStep) {
      if (lat < bounds.minLat || lat > bounds.maxLat) continue;
      const segs: string[] = [];
      for (let lon = bounds.minLon; lon <= bounds.maxLon; lon += 6) {
        const [x, y] = toSvg(lon, lat);
        segs.push(`${segs.length === 0 ? "M" : "L"}${x},${y}`);
      }
      const isEq = lat === 0;
      parts.push(
        `<path d="${segs.join(" ")}" fill="none" stroke="${isEq ? "#94A3B8" : "#DCE4EE"}" stroke-width="${isEq ? 0.8 : 0.5}" ${isEq ? 'stroke-dasharray="4,3"' : ""}/>`,
      );
    }
  }

  // 绘制 177 国真实海岸线多边形（防跨日界线拉丝）
  const highlightedCentroids: Array<{ name: string; x: number; y: number }> = [];
  for (const geom of WORLD_ATLAS.objects.countries.geometries) {
    const idStr = geom.id !== undefined ? String(geom.id).padStart(3, "0") : "";
    const nameStr = geom.properties?.name ?? "";
    if (!spec.includeAntarctica && (idStr === "010" || nameStr === "Antarctica")) {
      continue;
    }
    const hlColor =
      highlightMap.get(idStr)
      ?? highlightMap.get(nameStr.toLowerCase())
      ?? (scope === "china" && (idStr === "156" || idStr === "158") ? highlightDefault : undefined);
    const fill = hlColor ?? landColor;
    const polyList = geom.type === "Polygon" ? [geom.arcs as number[][]] : (geom.arcs as number[][][]);
    const pathD: string[] = [];
    let bestRingArea = -1;
    let bestCx = 0;
    let bestCy = 0;

    for (const poly of polyList) {
      for (const ringArcs of poly) {
        const ring = decodeRing(ringArcs);
        if (ring.length < 3) continue;
        // 切分跨日界线（|Δlon| > 180）的边，防止横穿全图拉丝
        const segments: Array<Array<[number, number]>> = [[]];
        for (let i = 0; i < ring.length; i += 1) {
          const cur = ring[i];
          const prev = i > 0 ? ring[i - 1] : null;
          if (prev && Math.abs(cur[0] - prev[0]) > 170) {
            segments.push([]);
          }
          segments[segments.length - 1].push(cur);
        }
        for (const seg of segments) {
          if (seg.length < 3) continue;
          let sumX = 0;
          let sumY = 0;
          const cmd = seg
            .map(([lon, lat], idx) => {
              const [sx, sy] = toSvg(lon, lat);
              sumX += sx;
              sumY += sy;
              return `${idx === 0 ? "M" : "L"}${sx},${sy}`;
            })
            .join(" ");
          pathD.push(`${cmd} Z`);
          if (hlColor && seg.length > bestRingArea) {
            bestRingArea = seg.length;
            bestCx = sumX / seg.length;
            bestCy = sumY / seg.length;
          }
        }
      }
    }
    if (pathD.length > 0) {
      parts.push(
        `<path d="${pathD.join(" ")}" fill="${fill}" stroke="${borderColor}" stroke-width="${hlColor ? 0.75 : 0.45}" stroke-linejoin="round"/>`,
      );
      if (hlColor && bestRingArea > 0 && nameStr) {
        highlightedCentroids.push({ name: nameStr, x: bestCx, y: bestCy });
      }
    }
  }

  // 标注
  if (spec.showLabels !== false) {
    if (scope === "world" && highlightedCentroids.length === 0) {
      for (const c of CONTINENT_LABELS) {
        const [x, y] = toSvg(c.lon, c.lat);
        parts.push(
          `<text x="${x}" y="${y}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="9.5" font-weight="600" fill="#334155" stroke="#FFFFFF" stroke-width="2.4" paint-order="stroke">${escapeXml(c.name)}</text>`,
        );
      }
    } else if (highlightedCentroids.length > 0 && highlightedCentroids.length <= 12) {
      for (const c of highlightedCentroids) {
        parts.push(
          `<text x="${c.x.toFixed(1)}" y="${c.y.toFixed(1)}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="8.5" font-weight="600" fill="#0F172A" stroke="#FFFFFF" stroke-width="2.2" paint-order="stroke">${escapeXml(c.name)}</text>`,
        );
      }
    }
  }

  // 城市/节点标记
  if (spec.markers?.length) {
    for (const m of spec.markers) {
      const [x, y] = toSvg(m.lon, m.lat);
      const mc = sanitizeColor(m.color, "#DC2626");
      parts.push(`<circle cx="${x}" cy="${y}" r="3.6" fill="${mc}" stroke="#FFFFFF" stroke-width="1.3"/>`);
      parts.push(
        `<text x="${(x + 6).toFixed(1)}" y="${(y + 3).toFixed(1)}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="8.5" font-weight="600" fill="#0F172A" stroke="#FFFFFF" stroke-width="2.2" paint-order="stroke">${escapeXml(m.name)}</text>`,
      );
    }
  }

  parts.push(`</g>`);

  // 底部图例
  if (spec.legend?.length) {
    const ly = padY + titleHeight + mapHeight + 17;
    const itemW = Math.min(130, Math.floor((width - padX * 2) / Math.max(1, spec.legend.length)));
    const startX = (width - itemW * spec.legend.length) / 2;
    spec.legend.forEach((item, idx) => {
      const lx = startX + idx * itemW;
      const lc = sanitizeColor(item.color, themeColor);
      parts.push(`<rect x="${lx.toFixed(1)}" y="${(ly - 7).toFixed(1)}" width="10" height="8" rx="1.5" fill="${lc}"/>`);
      parts.push(
        `<text x="${(lx + 14).toFixed(1)}" y="${ly.toFixed(1)}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="9" fill="#334155">${escapeXml(item.label)}</text>`,
      );
    });
  }

  parts.push(`</svg>`);
  return { svg: parts.join(""), width, height: totalHeight };
}
