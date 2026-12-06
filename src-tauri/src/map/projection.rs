//! Natural Earth 伪圆柱投影与视口适配（纯数学，无外部依赖）。

/// Natural Earth 伪圆柱投影（Tom Patterson 标准多项式系数）。
pub fn natural_earth(lon_deg: f64, lat_deg: f64) -> (f64, f64) {
    let lam = lon_deg.to_radians();
    let phi = lat_deg.clamp(-89.9, 89.9).to_radians();
    let phi2 = phi * phi;
    let phi4 = phi2 * phi2;
    let x = lam
        * (0.8707 - 0.131_979 * phi2
            + phi4 * (-0.013_791 + phi2 * (0.003_971 - 0.001_529 * phi2)));
    let y = phi
        * (1.007_226
            + phi2
                * (0.015_085
                    + phi4 * (-0.044_475 + 0.028_874 * phi2 - 0.005_916 * phi4)));
    (x, -y)
}

/// 视口 → 画布变换。
#[derive(Debug, Clone, Copy)]
pub struct Projection {
    pub width: f64,
    pub height: f64,
    scale: f64,
    offset_x: f64,
    offset_y: f64,
    bounds: [f64; 4],
}

impl Projection {
    /// 以给定经纬度边界和画布尺寸构建投影，保留 `padding` 像素边距。
    pub fn new(bounds: [f64; 4], width: f64, height: f64, padding: f64) -> Self {
        let [min_lon, max_lon, min_lat, max_lat] = bounds;
        let mut min_x = f64::MAX;
        let mut max_x = f64::MIN;
        let mut min_y = f64::MAX;
        let mut max_y = f64::MIN;

        // 沿视口四边采样，捕捉投影在纬线上的非线性。
        let steps = 32;
        for step in 0..=steps {
            let t = step as f64 / steps as f64;
            let lon = min_lon + (max_lon - min_lon) * t;
            let lat = min_lat + (max_lat - min_lat) * t;
            for (x, y) in [
                natural_earth(lon, min_lat),
                natural_earth(lon, max_lat),
                natural_earth(min_lon, lat),
                natural_earth(max_lon, lat),
            ] {
                min_x = min_x.min(x);
                max_x = max_x.max(x);
                min_y = min_y.min(y);
                max_y = max_y.max(y);
            }
        }
        let usable_width = (width - padding * 2.0).max(1.0);
        let usable_height = (height - padding * 2.0).max(1.0);
        let span_x = (max_x - min_x).max(1e-9);
        let span_y = (max_y - min_y).max(1e-9);
        let scale = (usable_width / span_x).min(usable_height / span_y);
        let offset_x = padding + (usable_width - span_x * scale) / 2.0 - min_x * scale;
        let offset_y = padding + (usable_height - span_y * scale) / 2.0 - min_y * scale;
        Self {
            width,
            height,
            scale,
            offset_x,
            offset_y,
            bounds,
        }
    }

    pub fn project(&self, lon: f64, lat: f64) -> (f64, f64) {
        let (x, y) = natural_earth(lon, lat);
        (x * self.scale + self.offset_x, y * self.scale + self.offset_y)
    }

    /// 中心纬度处的经度 1° 对应的像素宽度（用于比例尺）。
    pub fn pixels_per_degree(&self) -> f64 {
        let [_, _, min_lat, max_lat] = self.bounds;
        let mid_lat = (min_lat + max_lat) / 2.0;
        let (x0, _) = self.project(0.0, mid_lat);
        let (x1, _) = self.project(1.0, mid_lat);
        (x1 - x0).abs().max(1e-9)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-021
    #[test]
    fn projects_world_into_canvas_within_padding() {
        let projection = Projection::new([-180.0, 180.0, -60.0, 84.0], 960.0, 540.0, 24.0);
        for (lon, lat) in [(-180.0, 0.0), (0.0, 0.0), (180.0, 0.0), (0.0, 84.0)] {
            let (x, y) = projection.project(lon, lat);
            assert!(x >= 0.0 && x <= 960.0, "x={x} lon={lon}");
            assert!(y >= 0.0 && y <= 540.0, "y={y} lat={lat}");
        }
        assert!(projection.pixels_per_degree() > 0.0);
    }
}
