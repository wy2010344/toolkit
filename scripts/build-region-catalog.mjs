/**
 * 生成全国省 / 市 / 县三级目录(lib/regionmap/catalog.ts)。
 *
 * 数据来源:阿里云 DataV.GeoAtlas 的行政区划接口。
 *   全国 100000_full.json → 34 个省级
 *   省 xxx_full.json      → 地级市 / 直辖市辖区
 *   市 xxx_full.json      → 区县
 * 多带一带:名称 + 行政区划码 + 中心点(政府驻地近似坐标),供搜索、面包屑与地图定位。
 * 边界多边形不在这里存,由 app/api/region/area 按需取(见 lib/regionmap/server)。
 *
 * 用法:node scripts/build-region-catalog.mjs
 */
import fs from "node:fs";
import path from "node:path";

const BASE = "https://geo.datav.aliyun.com/areas_v3/bound";
const OUT = path.join(process.cwd(), "lib", "regionmap", "catalog.ts");
const CONCURRENCY = 6;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(code) {
  const url = `${BASE}/${code}_full.json`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      return Array.isArray(json.features) && json.features.length ? json.features : null;
    } catch (err) {
      if (attempt === 3) throw new Error(`${code}: ${err.message}`);
      await sleep(400 * attempt);
    }
  }
  return null;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function centerOf(f) {
  const p = f.properties ?? {};
  const c = Array.isArray(p.center) && p.center.length === 2 ? p.center : p.centroid;
  if (!Array.isArray(c) || c.length !== 2) throw new Error(`缺中心点: ${p.name ?? p.adcode}`);
  return [Number(c[0].toFixed(4)), Number(c[1].toFixed(4))];
}

async function main() {
  const t0 = Date.now();
  const nation = await fetchJson("100000");
  const provinces = nation.filter((f) => f.properties?.adcode && Number.isFinite(Number(f.properties.adcode)));
  console.log(`省级 ${provinces.length} 个`);

  const provs = [];
  const cities = [];
  const counties = [];

  for (const pf of provinces) {
    const p = pf.properties;
    const pcode = String(p.adcode);
    provs.push([pcode, p.name, ...centerOf(pf)]);

    const level1 = await fetchJson(pcode);
    if (!level1) {
      console.log(`  ${p.name}: 无下级数据,跳过`);
      continue;
    }

    // 第一层可能是地级市(省)也可能是市辖区(直辖市)
    const cityLike = level1.filter((f) => String(f.properties?.level) === "city");
    const countyLike = level1.filter((f) => String(f.properties?.level) !== "city");

    for (const cf of countyLike) {
      const c = cf.properties;
      counties.push([String(c.adcode), c.name, ...centerOf(cf), pcode]);
    }

    const subs = await mapLimit(cityLike, CONCURRENCY, async (cf) => {
      const c = cf.properties;
      const code = String(c.adcode);
      const grand = c.childrenNum > 0 ? await fetchJson(code) : null;
      return { cf, code, grand };
    });

    for (const { cf, code, grand } of subs) {
      const c = cf.properties;
      if (grand && grand.length) {
        cities.push([code, c.name, ...centerOf(cf), pcode]);
        for (const gf of grand) {
          const g = gf.properties;
          counties.push([String(g.adcode), g.name, ...centerOf(gf), code]);
        }
      } else {
        // 省直辖县级市 / 不设区的地级市(东莞、中山等):本身按县级处理,下级是乡镇街道
        counties.push([code, c.name, ...centerOf(cf), pcode]);
      }
    }
    console.log(`  ${p.name}: ${cityLike.length} 个下级`);
  }

  // 中心点转成紧凑元组,按编码排序,方便 diff
  provs.sort((a, b) => a[0].localeCompare(b[0]));
  cities.sort((a, b) => a[0].localeCompare(b[0]));
  counties.sort((a, b) => a[0].localeCompare(b[0]));

  const fmt = (rows) =>
    rows
      .map((r) => {
        const [code, name, lon, lat, parent] = r;
        return `  [${JSON.stringify(code)}, ${JSON.stringify(name)}, ${lon}, ${lat}, ${JSON.stringify(parent ?? "")}],`;
      })
      .join("\n");

  const content = `/**
 * 全国省 / 市 / 县三级行政区划目录(自动生成,勿手改)。
 * 生成脚本:node scripts/build-region-catalog.mjs
 * 数据来源:阿里云 DataV.GeoAtlas(https://geo.datav.aliyun.com/areas_v3/bound/)。
 * 仅含名称、编码、中心点(政府驻地近似坐标);边界由 /api/region/area 按需获取。
 */

export type CatalogLevel = 0 | 1 | 2;

export interface CatalogNode {
  code: string;
  name: string;
  level: CatalogLevel;
  center: [number, number];
  parent: string | null;
}

type Row = [code: string, name: string, lon: number, lat: number, parent?: string];

const PROVINCES: Row[] = [
${fmt(provs)}
];

const CITIES: Row[] = [
${fmt(cities)}
];

const COUNTIES: Row[] = [
${fmt(counties)}
];

export const CATALOG: CatalogNode[] = [
  ...PROVINCES.map(([code, name, lon, lat]) => ({ code, name, level: 0 as const, center: [lon, lat] as [number, number], parent: null })),
  ...CITIES.map(([code, name, lon, lat, parent]) => ({ code, name, level: 1 as const, center: [lon, lat] as [number, number], parent: parent ?? null })),
  ...COUNTIES.map(([code, name, lon, lat, parent]) => ({ code, name, level: 2 as const, center: [lon, lat] as [number, number], parent: parent ?? null })),
];

const BY_CODE = new Map(CATALOG.map((n) => [n.code, n]));

export function getNode(code: string): CatalogNode | undefined {
  return BY_CODE.get(code);
}

/** 从省到该节点的路径(不含"全国")。 */
export function pathOf(code: string): CatalogNode[] {
  const out: CatalogNode[] = [];
  let cur = BY_CODE.get(code);
  const guard = new Set<string>();
  while (cur && !guard.has(cur.code)) {
    guard.add(cur.code);
    out.unshift(cur);
    cur = cur.parent ? BY_CODE.get(cur.parent) : undefined;
  }
  return out;
}

/** 省级列表(按行政区划码排序)。 */
export function provinces(): CatalogNode[] {
  return CATALOG.filter((n) => n.level === 0);
}

/** 某节点下的直接子级;省的子级 = 地级市 + 直辖县,市的子级 = 区县。 */
export function childrenOf(code: string): CatalogNode[] {
  return CATALOG.filter((n) => n.parent === code);
}

export interface SearchHit {
  node: CatalogNode;
  path: CatalogNode[];
}

/** 按名称搜省 / 市 / 县;完全匹配 > 前缀 > 包含,同级按编码排序。 */
export function searchCatalog(query: string, limit = 12): SearchHit[] {
  const q = query.trim().replace(/\\s+/g, "");
  if (!q) return [];
  const scored: { node: CatalogNode; score: number }[] = [];
  for (const node of CATALOG) {
    const name = node.name;
    let score = -1;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.includes(q)) score = 2;
    // 去掉"省/市/县/区/自治州…"后缀再比一次,让"建水"能命中"建水县"
    else {
      const short = name.replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|自治县|地区|盟|省|市|区|县|旗)$/, "");
      if (short && (short === q || short.startsWith(q))) score = 1.5;
      else if (short && short.includes(q)) score = 2.5;
    }
    if (score >= 0) scored.push({ node, score });
  }
  scored.sort((a, b) => a.score - b.score || a.node.code.localeCompare(b.node.code));
  return scored.slice(0, limit).map(({ node }) => ({ node, path: pathOf(node.code) }));
}
`;

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, content);
  console.log(
    `写入 ${path.relative(process.cwd(), OUT)}:省 ${provs.length} / 市 ${cities.length} / 县 ${counties.length},` +
      ` ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB,${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
