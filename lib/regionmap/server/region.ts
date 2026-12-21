/**
 * 行政区划边界服务端加载器。
 *
 * 数据来源分两段:
 *   - 省 / 市 / 县边界与中心:阿里云 DataV.GeoAtlas(`${code}_full.json` 即下级边界集合,
 *     properties 带 name / center(政府驻地近似坐标) / level)。
 *   - 县以下的乡镇边界与村点位:锐多宝 map.ruiduobao.com 的县级批量包
 *     (`/downloadCountyBatch/county/{code}` zip 内 `乡镇/乡镇边界_*.geojson` 与
 *     `村级/村位置_点数据_*.geojson`);不设区的地级市(东莞、中山等)回退用
 *     `/downloadCityBatch/city/{code}`。
 *
 * 返回前统一做三件事:Douglas-Peucker 简化 + 坐标保留 4 位小数(约 11 m)、
 * 算面积(km²)与中心点(乡镇用多边形内部点),让前端拿到的 JSON 尽量小。
 */
import type { AreaResponse, DivisionChild, LngLat, MultiPolygon, Polygon, Ring, VillagePoint } from "../types";
import { boundsOf, interiorPoint, multiAreaKm2 } from "../geo";
import { unzip } from "./zip";

const DATAV = "https://geo.datav.aliyun.com/areas_v3/bound";
const RUIDUO = "https://map.ruiduobao.com";
const UA = "Mozilla/5.0 (compatible; toolkit-region-map/1.0; +https://toolkit-flax.vercel.app)";
/** 上游数据缓存 14 天:行政区划变动很慢,但偶尔有区划调整。 */
const REVALIDATE = 60 * 60 * 24 * 14;
const FETCH_TIMEOUT_MS = 28_000;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function fetchUpstream(url: string): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: { "User-Agent": UA, Accept: "*/*" },
      next: { revalidate: REVALIDATE },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/* ───────────────────────── 几何工具(服务端) ───────────────────────── */

function sqSegDist(p: LngLat, a: LngLat, b: LngLat): number {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

/** 闭合环的 Douglas-Peucker 简化(迭代实现,避免超长环递归过深)。 */
function simplifyRing(ring: LngLat[], tol: number): LngLat[] {
  const n = ring.length;
  if (n <= 6) return ring;
  const sqTol = tol * tol;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    if (last - first < 2) continue;
    let maxSq = sqTol;
    let idx = -1;
    for (let i = first + 1; i < last; i++) {
      const d = sqSegDist(ring[i]!, ring[first]!, ring[last]!);
      if (d > maxSq) {
        maxSq = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([first, idx], [idx, last]);
    }
  }
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i]!);
  return out.length >= 4 ? out : ring;
}

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

/** 四舍五入到 4 位小数,去掉连续重复点,保证闭合且至少 4 个点。 */
function tidyRing(ring: LngLat[]): Ring {
  const out: Ring = [];
  for (const [lon, lat] of ring) {
    const p: LngLat = [round4(lon), round4(lat)];
    const prev = out[out.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && (first[0] !== last[0] || first[1] !== last[1])) out.push([first[0], first[1]]);
  return out.length >= 4 ? out : ring;
}

/** GeoJSON Polygon / MultiPolygon → MultiPolygon(过滤退化环)。 */
function geometryToPolys(geometry: { type?: string; coordinates?: unknown } | null | undefined): MultiPolygon {
  if (!geometry?.coordinates) return [];
  const toRing = (r: unknown): Ring | null => {
    if (!Array.isArray(r) || r.length < 4) return null;
    const ring: Ring = [];
    for (const pt of r) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lon = Number(pt[0]);
      const lat = Number(pt[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      ring.push([lon, lat]);
    }
    if (ring.length < 4) return null;
    const a = ring[0]!;
    const b = ring[ring.length - 1]!;
    if (a[0] !== b[0] || a[1] !== b[1]) ring.push([a[0], a[1]]);
    return ring;
  };
  const toPoly = (p: unknown): Polygon => {
    if (!Array.isArray(p)) return [];
    const rings = p.map(toRing).filter((r): r is Ring => r !== null);
    return rings.length ? rings : [];
  };
  if (geometry.type === "Polygon") {
    const poly = toPoly(geometry.coordinates);
    return poly.length ? [poly] : [];
  }
  if (geometry.type === "MultiPolygon") {
    if (!Array.isArray(geometry.coordinates)) return [];
    return geometry.coordinates.map(toPoly).filter((p) => p.length > 0);
  }
  return [];
}

function simplifyPolys(polys: MultiPolygon, tol: number): MultiPolygon {
  const out: MultiPolygon = [];
  for (const poly of polys) {
    const rings = poly
      .map((ring) => tidyRing(simplifyRing(ring, tol)))
      .filter((ring) => ring.length >= 4);
    if (rings.length) out.push(rings);
  }
  return out;
}

function spanTolerance(polysList: MultiPolygon[]): number {
  const b = boundsOf(polysList);
  if (!b) return 0.0004;
  const span = Math.max(b.maxLon - b.minLon, b.maxLat - b.minLat);
  return Math.min(0.002, Math.max(0.0003, span * 0.0008));
}

function centerFromProps(p: Record<string, unknown>): LngLat | null {
  for (const key of ["center", "centroid"]) {
    const c = p[key];
    if (Array.isArray(c) && c.length >= 2) {
      const lon = Number(c[0]);
      const lat = Number(c[1]);
      if (Number.isFinite(lon) && Number.isFinite(lat)) return [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
    }
  }
  return null;
}

function areaOf(polys: MultiPolygon): number {
  return Math.round(multiAreaKm2(polys) * 10) / 10;
}

/* ───────────────────────── DataV:省 / 市 → 下级 ───────────────────────── */

interface DatavFeature {
  properties?: Record<string, unknown>;
  geometry?: { type?: string; coordinates?: unknown };
}

async function loadDatavChildren(code: string): Promise<AreaResponse | null> {
  let res: Response;
  try {
    res = await fetchUpstream(`${DATAV}/${code}_full.json`);
  } catch (err) {
    throw new HttpError(502, `边界数据源(DataV)请求失败:${(err as Error).message}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(502, `边界数据源(DataV)返回 HTTP ${res.status}`);

  let json: { features?: DatavFeature[] };
  try {
    json = (await res.json()) as { features?: DatavFeature[] };
  } catch {
    throw new HttpError(502, "边界数据源(DataV)返回了无法解析的内容");
  }

  const feats = (json.features ?? []).filter((f) => {
    const p = f?.properties;
    return p && p.adcode && String(p.adcode) !== "100000_JD" && f.geometry;
  });
  if (!feats.length) return null;

  // 全国数据里附带九段线(100000_JD):保留为装饰几何,不进入下级单位列表。
  const jd = (json.features ?? []).find(
    (f) => String(f?.properties?.adcode ?? "") === "100000_JD" && f.geometry,
  );
  const decor = jd ? simplifyPolys(geometryToPolys(jd.geometry), 0.001) : [];

  const raw = feats.map((f) => ({ f, polys: geometryToPolys(f.geometry) })).filter((r) => r.polys.length > 0);
  if (!raw.length) return null;
  const tol = spanTolerance(raw.map((r) => r.polys));

  const children: DivisionChild[] = [];
  for (const { f, polys } of raw) {
    const p = f.properties ?? {};
    const name = String(p.name ?? "").trim();
    const childCode = String(p.adcode ?? "").trim();
    if (!name || !childCode) continue;
    const simp = simplifyPolys(polys, tol);
    if (!simp.length) continue;
    const levelRaw = String(p.level ?? "");
    const level: DivisionChild["level"] =
      levelRaw === "province"
        ? "province"
        : levelRaw === "city"
          ? "city"
          : levelRaw === "district"
            ? "county"
            : "town";
    children.push({
      code: childCode,
      name,
      level,
      center: centerFromProps(p) ?? interiorPoint(simp),
      areaKm2: areaOf(simp),
      polys: simp,
    });
  }
  if (!children.length) return null;
  children.sort((a, b) => a.code.localeCompare(b.code));
  return { code, source: "datav", children, villages: [], ...(decor.length ? { decor } : {}) };
}

/* ───────────────────────── 锐多宝:县 → 乡镇 + 村点位 ───────────────────────── */

async function fetchBatchZip(kind: "county" | "city", code: string): Promise<Buffer | null> {
  const seg = kind === "county" ? "downloadCountyBatch/county" : "downloadCityBatch/city";
  const url = `${RUIDUO}/${seg}/${code}?format=geojson&year=2023&village=point_plus_xiang`;
  let res: Response;
  try {
    res = await fetchUpstream(url);
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("zip")) return null;
  return Buffer.from(await res.arrayBuffer());
}

interface TownFeature {
  properties?: Record<string, unknown>;
  geometry?: { type?: string; coordinates?: unknown };
}

interface VillageFeature {
  properties?: Record<string, unknown>;
  geometry?: { type?: string; coordinates?: unknown };
}

async function loadTownshipChildren(code: string): Promise<AreaResponse | null> {
  // 普通县 / 县级市走 county 包;不设区的地级市(东莞、中山、儋州、嘉峪关)county 包返回 400,回退 city 包。
  let buf: Buffer | null = null;
  let kind: "county" | "city" = "county";
  try {
    buf = await fetchBatchZip("county", code);
  } catch {
    buf = null;
  }
  if (!buf) {
    kind = "city";
    try {
      buf = await fetchBatchZip("city", code);
    } catch {
      buf = null;
    }
  }
  if (!buf) return null;

  let entries;
  try {
    entries = unzip(buf);
  } catch {
    return null;
  }
  const townEntry = entries.find((e) => e.name.includes("乡镇边界"));
  if (!townEntry) return null;
  const villageEntry = entries.find((e) => e.name.includes("村位置"));

  const villages: VillagePoint[] = [];
  if (villageEntry) {
    try {
      const vj = JSON.parse(villageEntry.data.toString("utf8")) as { features?: VillageFeature[] };
      for (const f of vj.features ?? []) {
        const c = (f.geometry?.coordinates ?? null) as unknown;
        if (!Array.isArray(c) || c.length < 2) continue;
        const lon = Number(c[0]);
        const lat = Number(c[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        const p = f.properties ?? {};
        const name = String(p.cun ?? p.name ?? "").trim();
        if (!name) continue;
        villages.push({
          name,
          town: String(p.xiang ?? "").trim(),
          lon: Math.round(lon * 1e5) / 1e5,
          lat: Math.round(lat * 1e5) / 1e5,
        });
      }
    } catch {
      // 村点解析失败不影响乡镇边界
    }
  }

  let tj: { features?: TownFeature[] };
  try {
    tj = JSON.parse(townEntry.data.toString("utf8")) as { features?: TownFeature[] };
  } catch {
    return null;
  }
  const raw = (tj.features ?? [])
    .map((f) => ({ f, polys: geometryToPolys(f.geometry) }))
    .filter((r) => r.polys.length > 0);
  if (!raw.length) return null;

  const tol = spanTolerance(raw.map((r) => r.polys));
  const villageByTown = new Map<string, number>();
  for (const v of villages) villageByTown.set(v.town, (villageByTown.get(v.town) ?? 0) + 1);

  const children: DivisionChild[] = [];
  for (const { f, polys } of raw) {
    const p = f.properties ?? {};
    const name = String(p.name ?? "").trim();
    if (!name) continue;
    const simp = simplifyPolys(polys, tol);
    if (!simp.length) continue;
    const childCode = String(p.code ?? p.adcode ?? "").trim();
    children.push({
      code: childCode,
      name,
      level: "town",
      center: interiorPoint(simp),
      areaKm2: areaOf(simp),
      polys: simp,
      villageCount: villageByTown.get(name) ?? 0,
    });
  }
  if (!children.length) return null;
  children.sort((a, b) => a.code.localeCompare(b.code));

  return {
    code,
    source: "ruiduobao",
    children,
    villages,
    note:
      kind === "city"
        ? "不设区的地级市,下级直接为镇/街道。"
        : undefined,
  };
}

/* ───────────────────────── 对外入口 ───────────────────────── */

const memo = new Map<string, AreaResponse>();
const MEMO_MAX = 24;

export async function loadArea(code: string): Promise<AreaResponse> {
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "行政区划码应为 6 位数字");
  const hit = memo.get(code);
  if (hit) {
    memo.delete(code);
    memo.set(code, hit);
    return hit;
  }

  let data: AreaResponse | null = null;
  let datavError: unknown = null;
  try {
    data = await loadDatavChildren(code);
  } catch (err) {
    datavError = err;
  }
  if (!data) {
    try {
      data = await loadTownshipChildren(code);
    } catch {
      data = null;
    }
  }
  if (!data) {
    if (datavError instanceof HttpError) throw datavError;
    throw new HttpError(404, "没有找到该行政区的下级边界数据");
  }

  memo.set(code, data);
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value as string);
  return data;
}
