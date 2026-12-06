//! 离线 Natural Earth 底图（TopoJSON）解码与缓存。
//!
//! 数据随包内置（`src-tauri/resources/geo/`），运行期零网络。
//! 110m / 50m / 10m 三档按视口懒加载，首次使用时解码并缓存。

use serde::Deserialize;
use std::sync::OnceLock;

use super::spec::Resolution;

type LonLat = [f64; 2];

/// 一个国家的几何：多个多边形，每个多边形包含外环与可选内环（洞）。
#[derive(Debug, Clone)]
pub struct Country {
    pub id: String,
    pub name: String,
    pub polygons: Vec<Vec<Vec<LonLat>>>,
}

#[derive(Debug, Deserialize)]
struct TopoAtlas {
    transform: TopoTransform,
    arcs: Vec<Vec<[f64; 2]>>,
    objects: TopoObjects,
}

#[derive(Debug, Deserialize)]
struct TopoTransform {
    scale: [f64; 2],
    translate: [f64; 2],
}

#[derive(Debug, Deserialize)]
struct TopoObjects {
    countries: GeometryCollection,
}

#[derive(Debug, Deserialize)]
struct GeometryCollection {
    geometries: Vec<Geometry>,
}

#[derive(Debug, Deserialize)]
struct Geometry {
    #[serde(default)]
    id: Option<serde_json::Value>,
    #[serde(default)]
    properties: Option<GeometryProperties>,
    arcs: GeometryArcs,
}

#[derive(Debug, Deserialize)]
struct GeometryProperties {
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum GeometryArcs {
    Polygon(Vec<Vec<i64>>),
    MultiPolygon(Vec<Vec<Vec<i64>>>),
}

fn decode_atlas(raw: &str) -> Vec<Country> {
    let atlas: TopoAtlas = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };
    let [scale_x, scale_y] = atlas.transform.scale;
    let [translate_x, translate_y] = atlas.transform.translate;

    // TopoJSON arc 存储为量化后的相对增量，先还原为连续的经纬度点。
    let arcs: Vec<Vec<LonLat>> = atlas
        .arcs
        .iter()
        .map(|arc| {
            let mut x = 0.0_f64;
            let mut y = 0.0_f64;
            arc.iter()
                .map(|[dx, dy]| {
                    x += dx;
                    y += dy;
                    [x * scale_x + translate_x, y * scale_y + translate_y]
                })
                .collect()
        })
        .collect();

    let mut countries = Vec::with_capacity(atlas.objects.countries.geometries.len());
    for geometry in atlas.objects.countries.geometries {
        let name = geometry
            .properties
            .as_ref()
            .and_then(|properties| properties.name.clone())
            .unwrap_or_default();
        let id = match geometry.id {
            Some(serde_json::Value::String(value)) => value,
            Some(serde_json::Value::Number(value)) => value.to_string(),
            _ => String::new(),
        };
        let polygons: Vec<Vec<Vec<LonLat>>> = match geometry.arcs {
            GeometryArcs::Polygon(rings) => vec![rings
                .iter()
                .map(|ring| stitch_ring(&arcs, ring))
                .filter(|ring| ring.len() >= 3)
                .collect::<Vec<_>>()]
            .into_iter()
            .filter(|polygon| !polygon.is_empty())
            .collect(),
            GeometryArcs::MultiPolygon(polygons) => polygons
                .iter()
                .map(|polygon| {
                    polygon
                        .iter()
                        .map(|ring| stitch_ring(&arcs, ring))
                        .filter(|ring| ring.len() >= 3)
                        .collect::<Vec<_>>()
                })
                .filter(|polygon: &Vec<Vec<LonLat>>| !polygon.is_empty())
                .collect(),
        };
        if polygons.is_empty() {
            continue;
        }
        countries.push(Country {
            id,
            name,
            polygons,
        });
    }
    countries
}

/// 把 arc 索引序列拼成一个环；负索引表示反向引用。
fn stitch_ring(arcs: &[Vec<LonLat>], indices: &[i64]) -> Vec<LonLat> {
    let mut ring: Vec<LonLat> = Vec::new();
    for (position, index) in indices.iter().enumerate() {
        // TopoJSON：非负索引直接取 arcs[i]（0 基）；负索引为反向引用 arcs[~i] = arcs[-i-1]。
        let arc_index = if *index >= 0 {
            *index as usize
        } else {
            (*index).unsigned_abs() as usize - 1
        };
        let Some(arc) = arcs.get(arc_index) else {
            return Vec::new();
        };
        // 相邻 arc 共享一个端点：正向 arc 跳过首点；反向 arc 的重复点位于反序序列末尾，跳过末点。
        let reversed = *index < 0;
        let points: Vec<LonLat> = if reversed {
            arc.iter().rev().copied().collect()
        } else {
            arc.clone()
        };
        let last_index = points.len().saturating_sub(1);
        for (offset, point) in points.into_iter().enumerate() {
            if position > 0 {
                if !reversed && offset == 0 {
                    continue;
                }
                if reversed && offset == last_index {
                    continue;
                }
            }
            ring.push(point);
        }
    }
    ring
}

fn load_110m() -> &'static Vec<Country> {
    static CACHE: OnceLock<Vec<Country>> = OnceLock::new();
    CACHE.get_or_init(|| {
        decode_atlas(include_str!("../../resources/geo/countries-110m.json"))
    })
}

fn load_50m() -> &'static Vec<Country> {
    static CACHE: OnceLock<Vec<Country>> = OnceLock::new();
    CACHE.get_or_init(|| {
        decode_atlas(include_str!("../../resources/geo/countries-50m.json"))
    })
}

fn load_10m() -> &'static Vec<Country> {
    static CACHE: OnceLock<Vec<Country>> = OnceLock::new();
    CACHE.get_or_init(|| {
        decode_atlas(include_str!("../../resources/geo/countries-10m.json"))
    })
}

/// 按分辨率取国家几何（首次调用解码并缓存）。
pub fn countries(resolution: Resolution) -> &'static [Country] {
    match resolution {
        Resolution::R110 => load_110m(),
        Resolution::R50 => load_50m(),
        Resolution::R10 => load_10m(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-021
    #[test]
    fn decodes_natural_earth_countries_with_real_geometry() {
        let countries = countries(Resolution::R110);
        assert!(countries.len() > 150, "110m 应包含 150+ 国家，实际 {}", countries.len());
        let china = countries
            .iter()
            .find(|country| country.name == "China")
            .expect("应包含 China");
        assert_eq!(china.id, "156");
        assert!(china.polygons.iter().any(|polygon| polygon[0].len() > 10));
    }

}
