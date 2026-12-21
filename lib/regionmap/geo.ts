/**
 * 行政区划图册的纯几何与地理计算(不依赖 DOM,客户端/服务端通用)。
 */
import type { LngLat, MultiPolygon, Polygon, Ring, VillagePoint } from "./types";

/** 村点位的稳定 key(重名时靠坐标区分)。 */
export function villageKey(v: VillagePoint): string {
  return `${v.town}|${v.name}|${v.lon},${v.lat}`;
}

const KM_PER_LAT = 110.57;
const KM_PER_LON_EQ = 111.32;

/** 环的带符号面积(经纬度平面,经度按纬度余弦缩放,单位 km²)。 */
export function ringAreaKm2(ring: Ring): number {
  if (ring.length < 4) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[i + 1]!;
    sum += x1 * y2 - x2 * y1;
  }
  const lat0 = ringLat(ring);
  return (sum / 2) * KM_PER_LON_EQ * Math.cos((lat0 * Math.PI) / 180) * KM_PER_LAT;
}

/** 多边形(外环减洞)面积 km²。 */
export function polygonAreaKm2(poly: Polygon): number {
  let a = 0;
  for (const ring of poly) a += ringAreaKm2(ring);
  return Math.abs(a);
}

export function multiAreaKm2(polys: MultiPolygon): number {
  let a = 0;
  for (const poly of polys) a += polygonAreaKm2(poly);
  return a;
}

/** 环的纬度(取平均)。 */
function ringLat(ring: Ring): number {
  let s = 0;
  for (const p of ring) s += p[1];
  return ring.length ? s / ring.length : 0;
}

/** 极简的"点在环内"射线法(不计边界上的退化情况)。 */
function pointInRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    const hit = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(lon: number, lat: number, poly: Polygon): boolean {
  if (!poly.length || !pointInRing(lon, lat, poly[0]!)) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(lon, lat, poly[i]!)) return false;
  }
  return true;
}

export function pointInMulti(lon: number, lat: number, polys: MultiPolygon): boolean {
  for (const poly of polys) if (pointInPolygon(lon, lat, poly)) return true;
  return false;
}

/** 环的几何质心(鞋带公式;退化时退回顶点平均)。 */
export function ringCentroid(ring: Ring): LngLat {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[i + 1]!;
    const f = x1 * y2 - x2 * y1;
    a += f;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-18) {
    let sx = 0;
    let sy = 0;
    for (const p of ring) {
      sx += p[0];
      sy += p[1];
    }
    return [sx / Math.max(1, ring.length), sy / Math.max(1, ring.length)];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

function bboxOf(polys: MultiPolygon) {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const poly of polys)
    for (const ring of poly)
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
  return { minLon, minLat, maxLon, maxLat };
}

/**
 * 多边形内部一个适合放标签的点:
 * 先试面积加权质心(在内部就用),否则在包围盒网格里找"离边界最远"的内部点。
 * 对凹形乡镇比单纯质心可靠,不会把标注甩到邻镇去。
 */
export function interiorPoint(polys: MultiPolygon): LngLat {
  if (!polys.length) return [0, 0];
  // 面积最大的多边形
  let best = polys[0]!;
  let bestArea = -1;
  for (const poly of polys) {
    const a = Math.abs(ringAreaKm2(poly[0] ?? []));
    if (a > bestArea) {
      bestArea = a;
      best = poly;
    }
  }
  const c = ringCentroid(best[0] ?? []);
  if (pointInPolygon(c[0], c[1], best)) return c;

  const { minLon, minLat, maxLon, maxLat } = bboxOf([best]);
  // 边界采样(每隔若干顶点取一个,足够近似"离边界距离")
  const outer = best[0] ?? [];
  const step = Math.max(1, Math.floor(outer.length / 120));
  const samples: LngLat[] = [];
  for (let i = 0; i < outer.length; i += step) samples.push(outer[i]!);
  let bestPt: LngLat | null = null;
  let bestScore = -1;
  const N = 24;
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      const lon = minLon + ((maxLon - minLon) * i) / N;
      const lat = minLat + ((maxLat - minLat) * j) / N;
      if (!pointInPolygon(lon, lat, best)) continue;
      let d = Infinity;
      for (const s of samples) {
        const dx = (lon - s[0]) * Math.cos((lat * Math.PI) / 180);
        const dy = lat - s[1];
        const dd = dx * dx + dy * dy;
        if (dd < d) d = dd;
      }
      if (d > bestScore) {
        bestScore = d;
        bestPt = [lon, lat];
      }
    }
  }
  return bestPt ?? c;
}

/** 大圆距离(km)。 */
export function distanceKm(a: LngLat | [number, number], b: LngLat | [number, number]): number {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** 从 a 到 b 的初始方位角(0–360°,正北为 0,顺时针)。 */
export function bearingDeg(a: [number, number], b: [number, number]): number {
  const toRad = Math.PI / 180;
  const φ1 = a[1] * toRad;
  const φ2 = b[1] * toRad;
  const Δλ = (b[0] - a[0]) * toRad;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const DIRS = ["正北", "东北", "正东", "东南", "正南", "西南", "正西", "西北"];

/** 方位角转八方位文字。 */
export function bearingLabel(deg: number): string {
  const i = Math.round(deg / 45) % 8;
  return DIRS[i]!;
}

export function formatDistance(km: number): string {
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** 多边形集合的包围盒(包含空集合时为 null)。 */
export function boundsOf(polys: MultiPolygon[]) {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const multi of polys)
    for (const poly of multi)
      for (const ring of poly)
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
  if (!Number.isFinite(minLon)) return null;
  return { minLon, minLat, maxLon, maxLat };
}
