//! Moteur géométrique WebAssembly de LogPoseMap.
//!
//! Crate sans dépendance externe exposant une ABI C minimale consommée par
//! `src/services/geo/geoEngine.ts`. Les formules reproduisent exactement celles
//! de `free-rider-front/src/utils/navigation.ts` (parité vérifiée par tests) :
//! distances haversine, caps, projection sur polyligne et localisation le long
//! d'un itinéraire préparé.

use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};
use std::ptr;
use std::slice;
use std::sync::{Mutex, MutexGuard};

const EARTH_RADIUS_METERS: f64 = 6_371_000.0;
/// Taille maximale d'un itinéraire indexé (garde-fou mémoire).
const MAX_ROUTE_POINTS: usize = 200_000;

#[derive(Clone, Copy)]
struct Point {
    lat: f64,
    lon: f64,
}

struct RouteIndex {
    points: Vec<Point>,
    cumulative: Vec<f64>,
    length: f64,
}

static REGISTRY: Mutex<Vec<Option<RouteIndex>>> = Mutex::new(Vec::new());

fn lock_registry() -> MutexGuard<'static, Vec<Option<RouteIndex>>> {
    REGISTRY.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn is_valid_coords(lat: f64, lon: f64) -> bool {
    lat.is_finite()
        && (-90.0..=90.0).contains(&lat)
        && lon.is_finite()
        && (-180.0..=180.0).contains(&lon)
}

fn to_radians(degrees: f64) -> f64 {
    (degrees * std::f64::consts::PI) / 180.0
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    if value < min {
        min
    } else if value > max {
        max
    } else {
        value
    }
}

fn normalize_bearing_internal(degrees: f64) -> f64 {
    if !degrees.is_finite() {
        return 0.0;
    }
    let normalized = ((degrees % 360.0) + 360.0) % 360.0;
    if normalized == 0.0 {
        0.0
    } else {
        normalized
    }
}

fn haversine_internal(a: Point, b: Point) -> f64 {
    if !is_valid_coords(a.lat, a.lon) || !is_valid_coords(b.lat, b.lon) {
        return 0.0;
    }
    let d_lat = to_radians(b.lat - a.lat);
    let d_lon = to_radians(b.lon - a.lon);
    let lat1 = to_radians(a.lat);
    let lat2 = to_radians(b.lat);
    let sin_lat = (d_lat / 2.0).sin();
    let sin_lon = (d_lon / 2.0).sin();
    let h = sin_lat * sin_lat + lat1.cos() * lat2.cos() * sin_lon * sin_lon;
    2.0 * EARTH_RADIUS_METERS * h.sqrt().min(1.0).asin()
}

fn bearing_internal(a: Point, b: Point) -> f64 {
    if !is_valid_coords(a.lat, a.lon) || !is_valid_coords(b.lat, b.lon) {
        return 0.0;
    }
    if a.lat == b.lat && a.lon == b.lon {
        return 0.0;
    }
    let lat1 = to_radians(a.lat);
    let lat2 = to_radians(b.lat);
    let d_lon = to_radians(b.lon - a.lon);
    let y = d_lon.sin() * lat2.cos();
    let x = lat1.cos() * lat2.sin() - lat1.sin() * lat2.cos() * d_lon.cos();
    normalize_bearing_internal((y.atan2(x) * 180.0) / std::f64::consts::PI)
}

fn project_on_segment(point: Point, start: Point, end: Point) -> (Point, f64) {
    let reference_lat = to_radians((start.lat + end.lat + point.lat) / 3.0);
    let raw_cos = reference_lat.cos();
    let cos_lat = if raw_cos == 0.0 || raw_cos.is_nan() {
        1.0
    } else {
        raw_cos
    };
    let ax = start.lon * cos_lat;
    let ay = start.lat;
    let bx = end.lon * cos_lat;
    let by = end.lat;
    let px = point.lon * cos_lat;
    let py = point.lat;
    let dx = bx - ax;
    let dy = by - ay;
    let length_squared = dx * dx + dy * dy;
    let mut t = 0.0;
    if length_squared > 0.0 {
        t = clamp(
            ((px - ax) * dx + (py - ay) * dy) / length_squared,
            0.0,
            1.0,
        );
    }
    (
        Point {
            lat: start.lat + (end.lat - start.lat) * t,
            lon: start.lon + (end.lon - start.lon) * t,
        },
        t,
    )
}

fn locate_internal(index: &RouteIndex, distance: f64) -> Option<(Point, f64)> {
    let count = index.points.len();
    if count == 0 {
        return None;
    }
    if count == 1 {
        return Some((index.points[0], 0.0));
    }
    let safe_distance = if distance.is_nan() { 0.0 } else { distance };
    let clamped = clamp(safe_distance, 0.0, index.length);
    let mut segment = 0usize;
    while segment + 2 < count && index.cumulative[segment + 1] <= clamped {
        segment += 1;
    }
    let start = index.points[segment];
    let end = index.points[segment + 1];
    let segment_length = index.cumulative[segment + 1] - index.cumulative[segment];
    let t = if segment_length > 0.0 {
        clamp((clamped - index.cumulative[segment]) / segment_length, 0.0, 1.0)
    } else {
        0.0
    };
    let position = Point {
        lat: start.lat + (end.lat - start.lat) * t,
        lon: start.lon + (end.lon - start.lon) * t,
    };
    Some((position, bearing_internal(start, end)))
}

/// Alloue `len` octets alignés sur 8 octets et retourne le pointeur (0 si échec).
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return ptr::null_mut();
    }
    match Layout::from_size_align(len, 8) {
        Ok(layout) => unsafe { raw_alloc(layout) },
        Err(_) => ptr::null_mut(),
    }
}

/// Libère un bloc précédemment alloué par `alloc`.
#[no_mangle]
pub extern "C" fn dealloc(pointer: *mut u8, len: usize) {
    if pointer.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, 8) {
        unsafe { raw_dealloc(pointer, layout) };
    }
}

#[no_mangle]
pub extern "C" fn haversine_meters(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    haversine_internal(Point { lat: lat1, lon: lon1 }, Point { lat: lat2, lon: lon2 })
}

#[no_mangle]
pub extern "C" fn bearing_degrees(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    bearing_internal(Point { lat: lat1, lon: lon1 }, Point { lat: lat2, lon: lon2 })
}

#[no_mangle]
pub extern "C" fn normalize_bearing(degrees: f64) -> f64 {
    normalize_bearing_internal(degrees)
}

/// Crée un index d'itinéraire à partir de `count` paires `[lat, lon]` (f64).
/// Retourne l'identifiant (≥ 1) ou 0 en cas d'échec.
#[no_mangle]
pub extern "C" fn route_index_create(points_pointer: *const f64, count: usize) -> u32 {
    if points_pointer.is_null() || count == 0 || count > MAX_ROUTE_POINTS {
        return 0;
    }
    let flat = unsafe { slice::from_raw_parts(points_pointer, count * 2) };
    let mut points = Vec::with_capacity(count);
    for index in 0..count {
        let lat = flat[index * 2];
        let lon = flat[index * 2 + 1];
        if !is_valid_coords(lat, lon) {
            return 0;
        }
        points.push(Point { lat, lon });
    }
    let mut cumulative = Vec::with_capacity(count);
    cumulative.push(0.0);
    for index in 1..count {
        let previous = cumulative[index - 1];
        let distance = haversine_internal(points[index - 1], points[index]);
        cumulative.push(previous + distance);
    }
    let length = cumulative.last().copied().unwrap_or(0.0);
    let route_index = RouteIndex {
        points,
        cumulative,
        length,
    };
    let mut registry = lock_registry();
    registry.push(Some(route_index));
    registry.len() as u32
}

/// Libère un index d'itinéraire. Sans effet si l'identifiant est inconnu.
#[no_mangle]
pub extern "C" fn route_index_free(id: u32) {
    if id == 0 {
        return;
    }
    let mut registry = lock_registry();
    if let Some(slot) = registry.get_mut((id - 1) as usize) {
        *slot = None;
    }
}

#[no_mangle]
pub extern "C" fn route_index_length(id: u32) -> f64 {
    if id == 0 {
        return 0.0;
    }
    let registry = lock_registry();
    registry
        .get((id - 1) as usize)
        .and_then(|slot| slot.as_ref())
        .map(|index| index.length)
        .unwrap_or(0.0)
}

/// Projette `(lat, lon)` sur l'itinéraire `id`.
/// Écrit `[distanceMeters, progressMeters, segmentIndex, geometryIndex, pointLat, pointLon]`
/// dans `out_pointer` (6 f64) et retourne 1, ou retourne 0 si l'index est invalide.
#[no_mangle]
pub extern "C" fn route_index_project(
    id: u32,
    lat: f64,
    lon: f64,
    out_pointer: *mut f64,
) -> i32 {
    if id == 0 || out_pointer.is_null() || !is_valid_coords(lat, lon) {
        return 0;
    }
    let point = Point { lat, lon };
    let registry = lock_registry();
    let Some(Some(index)) = registry.get((id - 1) as usize) else {
        return 0;
    };
    if index.points.is_empty() {
        return 0;
    }
    let result = if index.points.len() == 1 {
        let first = index.points[0];
        (
            haversine_internal(point, first),
            0.0,
            0usize,
            0usize,
            first,
        )
    } else {
        let mut best: Option<(f64, f64, usize, usize, Point)> = None;
        for segment in 0..index.points.len() - 1 {
            let start = index.points[segment];
            let end = index.points[segment + 1];
            let (projected, t) = project_on_segment(point, start, end);
            let distance = haversine_internal(point, projected);
            let segment_length = index.cumulative[segment + 1] - index.cumulative[segment];
            let progress = index.cumulative[segment] + segment_length * t;
            let is_better = match best {
                None => true,
                Some((best_distance, _, _, _, _)) => distance < best_distance,
            };
            if is_better {
                best = Some((distance, progress, segment, segment + 1, projected));
            }
        }
        match best {
            Some(value) => value,
            None => return 0,
        }
    };
    let (distance, progress, segment, geometry_index, projected) = result;
    let out = unsafe { slice::from_raw_parts_mut(out_pointer, 6) };
    out[0] = distance;
    out[1] = progress;
    out[2] = segment as f64;
    out[3] = geometry_index as f64;
    out[4] = projected.lat;
    out[5] = projected.lon;
    1
}

/// Localise un point le long de l'itinéraire à `distance_meters` du départ.
/// Écrit `[lat, lon, heading]` (3 f64) dans `out_pointer` et retourne 1.
#[no_mangle]
pub extern "C" fn route_index_locate(
    id: u32,
    distance_meters: f64,
    out_pointer: *mut f64,
) -> i32 {
    if id == 0 || out_pointer.is_null() {
        return 0;
    }
    let registry = lock_registry();
    let Some(Some(index)) = registry.get((id - 1) as usize) else {
        return 0;
    };
    let Some((position, heading)) = locate_internal(index, distance_meters) else {
        return 0;
    };
    let out = unsafe { slice::from_raw_parts_mut(out_pointer, 3) };
    out[0] = position.lat;
    out[1] = position.lon;
    out[2] = heading;
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    fn point(lat: f64, lon: f64) -> Point {
        Point { lat, lon }
    }

    #[test]
    fn haversine_et_cap_de_reference() {
        let lyon = point(45.764, 4.8357);
        let belle_cour = point(45.7575, 4.8322);
        let distance = haversine_internal(lyon, belle_cour);
        assert!((distance - 772.0).abs() < 5.0, "distance inattendue : {distance}");
        assert_eq!(haversine_internal(lyon, lyon), 0.0);

        let bearing = bearing_internal(point(0.0, 0.0), point(1.0, 0.0));
        assert!((bearing - 0.0).abs() < 1e-9);
        let east = bearing_internal(point(0.0, 0.0), point(0.0, 1.0));
        assert!((east - 90.0).abs() < 1e-9);
        assert_eq!(bearing_internal(lyon, lyon), 0.0);
    }

    #[test]
    fn coordonnees_invalides_retournent_zero() {
        assert_eq!(haversine_internal(point(91.0, 0.0), point(0.0, 0.0)), 0.0);
        assert_eq!(haversine_internal(point(0.0, f64::NAN), point(0.0, 0.0)), 0.0);
        assert_eq!(bearing_internal(point(0.0, 181.0), point(0.0, 0.0)), 0.0);
        assert_eq!(normalize_bearing_internal(f64::INFINITY), 0.0);
    }

    #[test]
    fn normalisation_du_cap() {
        assert_eq!(normalize_bearing_internal(370.0), 10.0);
        assert_eq!(normalize_bearing_internal(-10.0), 350.0);
        assert_eq!(normalize_bearing_internal(720.0), 0.0);
        assert_eq!(normalize_bearing_internal(-0.0), 0.0);
    }

    #[test]
    fn projection_et_localisation_sur_un_itineraire() {
        let mut flat = vec![45.75_f64, 4.85, 45.76, 4.85, 45.76, 4.86];
        let id = route_index_create(flat.as_mut_ptr(), 3);
        assert!(id >= 1);
        let length = route_index_length(id);
        assert!(length > 0.0);

        let mut out = [0.0_f64; 6];
        assert_eq!(route_index_project(id, 45.755, 4.85, out.as_mut_ptr()), 1);
        assert!(out[0] < 1.0, "point sur le segment : distance {}", out[0]);
        assert_eq!(out[2], 0.0);
        assert_eq!(out[3], 1.0);
        assert!((out[4] - 45.755).abs() < 1e-9);
        assert!(out[1] > 0.0 && out[1] < length);

        let mut located = [0.0_f64; 3];
        assert_eq!(route_index_locate(id, 0.0, located.as_mut_ptr()), 1);
        assert!((located[0] - 45.75).abs() < 1e-9);
        assert!((located[1] - 4.85).abs() < 1e-9);
        assert!(located[2].abs() < 1e-6, "cap plein nord attendu : {}", located[2]);

        assert_eq!(route_index_locate(id, length, located.as_mut_ptr()), 1);
        assert!((located[0] - 45.76).abs() < 1e-9);
        assert!((located[1] - 4.86).abs() < 1e-9);
        assert!((located[2] - 90.0).abs() < 0.5, "cap plein est attendu : {}", located[2]);

        route_index_free(id);
        assert_eq!(route_index_length(id), 0.0);
        assert_eq!(route_index_project(id, 45.755, 4.85, out.as_mut_ptr()), 0);
        assert_eq!(route_index_locate(id, 0.0, located.as_mut_ptr()), 0);
    }

    #[test]
    fn points_dupliques_et_segments_nuls() {
        let mut flat = vec![45.75_f64, 4.85, 45.75, 4.85, 45.75, 4.85];
        let id = route_index_create(flat.as_mut_ptr(), 3);
        assert!(id >= 1);
        assert_eq!(route_index_length(id), 0.0);

        let mut located = [0.0_f64; 3];
        assert_eq!(route_index_locate(id, 10.0, located.as_mut_ptr()), 1);
        assert_eq!(located[0], 45.75);
        assert_eq!(located[1], 4.85);
        assert_eq!(located[2], 0.0);

        let mut out = [0.0_f64; 6];
        assert_eq!(route_index_project(id, 45.75, 4.85, out.as_mut_ptr()), 1);
        assert_eq!(out[2], 0.0);
        route_index_free(id);
    }

    #[test]
    fn point_unique_et_identifiants_invalides() {
        let mut flat = vec![45.75_f64, 4.85];
        let id = route_index_create(flat.as_mut_ptr(), 1);
        assert!(id >= 1);
        let mut out = [0.0_f64; 6];
        assert_eq!(route_index_project(id, 45.75, 4.85, out.as_mut_ptr()), 1);
        assert_eq!(out[3], 0.0);
        assert_eq!(out[1], 0.0);
        route_index_free(id);

        assert_eq!(route_index_create(std::ptr::null(), 3), 0);
        assert_eq!(route_index_create(flat.as_mut_ptr(), 0), 0);
        let mut located = [0.0_f64; 3];
        assert_eq!(route_index_locate(0, 0.0, located.as_mut_ptr()), 0);
        assert_eq!(route_index_free(9999), ());
    }

    #[test]
    fn allocation_et_desallocation() {
        let pointer = alloc(64);
        assert!(!pointer.is_null());
        dealloc(pointer, 64);
        assert!(alloc(0).is_null());
        dealloc(std::ptr::null_mut(), 64);
    }
}
