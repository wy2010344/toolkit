/**
 * 行政区划图册主界面。
 *
 * 全国 → 省 → 市 → 县 → 乡镇 逐级下钻:
 *   - 省 / 市 / 县边界与中心来自 DataV.GeoAtlas;
 *   - 县以下乡镇边界、村/社区点位来自锐多宝批量包(经 /api/region/area 服务端代理)。
 * 地图自绘 SVG(RegionMapCanvas):点地块直接下钻,乡镇点选看村点位与到中心的直线距离,支持缩放平移。
 * 当前行政单位同步到 ?code=xxxxxx,可直接收藏或分享(例如 /tools/region-map?code=532524 建水县)。
 */
"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, CaretRight, MagnifyingGlass, MapPinArea } from "@phosphor-icons/react/dist/ssr";
import { Notice, Spinner, cn } from "@/components/ui";
import {
  childrenOf,
  getNode,
  pathOf,
  provinces,
  searchCatalog,
  type CatalogNode,
} from "@/lib/regionmap/catalog";
import { bearingDeg, bearingLabel, distanceKm, formatDistance, villageKey } from "@/lib/regionmap/geo";
import type { AreaResponse, ChildLevel, DivisionChild, VillagePoint } from "@/lib/regionmap/types";
import { RegionMapCanvas } from "./RegionMapCanvas";

const PROVINCE_CARDS = provinces().map((p) => ({ node: p, children: childrenOf(p.code).length }));

function levelText(level: ChildLevel): string {
  return level === "province"
    ? "省级"
    : level === "city"
      ? "地市"
      : level === "county"
        ? "区县"
        : "乡镇";
}

function badgeCls(level: ChildLevel): string {
  return level === "province"
    ? "bg-acc-yellow-bg text-acc-yellow-fg"
    : level === "city"
      ? "bg-acc-blue-bg text-acc-blue-fg"
      : level === "county"
        ? "bg-acc-green-bg text-acc-green-fg"
        : "bg-acc-orange-bg text-acc-orange-fg";
}

function BrandBar() {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <MapPinArea size={18} className="shrink-0 text-ink" />
        <h1 className="truncate text-[15px] font-semibold tracking-tight text-ink">行政区划图册</h1>
        <span className="hidden shrink-0 text-[11px] text-faint sm:inline">省 · 市 · 县 · 乡 · 村</span>
      </div>
      <Link
        href="/"
        className="inline-flex shrink-0 items-center gap-1 text-[12px] text-muted transition-colors hover:text-ink"
      >
        <ArrowLeft size={13} />
        工具箱
      </Link>
    </div>
  );
}

function SearchBox({ onPick }: { onPick: (code: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = q.trim() ? searchCatalog(q, 10) : [];

  return (
    <div className="relative">
      <MagnifyingGlass size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 160)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits[0]) {
            onPick(hits[0].node.code);
            setQ("");
            setOpen(false);
          } else if (e.key === "Escape") {
            setQ("");
            setOpen(false);
          }
        }}
        placeholder="搜省 / 市 / 县,如 建水、红河州"
        aria-label="搜索行政区划"
        className="h-9 w-full rounded-md border border-line bg-surface pl-8 pr-2.5 text-[13px] text-ink outline-none placeholder:text-faint focus:border-line-strong focus:ring-2 focus:ring-ink/10"
      />
      {open && q.trim() && (
        <ul className="absolute left-0 right-0 top-10 z-30 max-h-80 overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.35)]">
          {hits.length === 0 ? (
            <li className="px-3 py-2 text-[12px] text-faint">没找到匹配的省市县(乡镇可在县视图的列表里找)</li>
          ) : (
            hits.map((h) => (
              <li key={h.node.code}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onPick(h.node.code);
                    setQ("");
                    setOpen(false);
                  }}
                  className="flex w-full items-baseline justify-between gap-3 px-3 py-1.5 text-left hover:bg-surface-mute"
                >
                  <span className="shrink-0 text-[13px] text-ink">{h.node.name}</span>
                  <span className="truncate text-[11px] text-faint">
                    {h.path
                      .slice(0, -1)
                      .map((n) => n.name)
                      .join(" / ") || "全国"}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-2 py-1.5">
      <dt className="text-[10.5px] text-faint">{label}</dt>
      <dd className="mt-0.5 text-[13px] font-medium leading-tight text-ink">{value}</dd>
      {sub && <dd className="mt-0.5 text-[10.5px] text-faint">{sub}</dd>}
    </div>
  );
}

type Go = (code: string | null) => void;

export function RegionMapApp() {
  const router = useRouter();
  const sp = useSearchParams();
  const raw = sp.get("code");
  const code = raw && getNode(raw) ? raw : null;

  const go: Go = (next) => {
    router.push(next ? `/tools/region-map?code=${next}` : "/tools/region-map", { scroll: false });
  };

  if (!code) return <HomeView go={go} />;
  // key:切换行政单位时整块重挂载,选中项、筛选、缩放自然复位
  return <NodeView key={code} code={code} go={go} />;
}

/* ───────────────────────── 首页:全国地图 + 省份列表 ───────────────────────── */

/** 全国地图上的省份标注用短名(去掉“省/市/自治区/特别行政区”等后缀,避免标签拥挤)。 */
function shortProvinceName(name: string): string {
  return name.replace(/(壮族自治区|回族自治区|维吾尔自治区|特别行政区|自治区|省|市)$/u, "");
}

/** 顶层全国省级边界地图:点任一省份直接进入该省地市视图。 */
function NationMapPanel({ go }: { go: Go }) {
  const [data, setData] = useState<AreaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/region/area?code=100000", { signal: ctrl.signal })
      .then(async (res) => {
        const j = (await res.json().catch(() => null)) as unknown;
        if (!res.ok) {
          const msg =
            j && typeof j === "object" && "error" in j && typeof j.error === "string"
              ? j.error
              : `加载失败(HTTP ${res.status})`;
          throw new Error(msg);
        }
        return j as AreaResponse;
      })
      .then((j) => {
        if (!ctrl.signal.aborted) {
          setData(j);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "加载失败");
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [retry]);

  if (loading) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-surface px-6 text-center">
        <Spinner className="h-5 w-5 text-muted" />
        <div className="text-[13px] text-muted">正在加载全国省级边界…</div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-surface px-6 text-center">
        <Notice tone="error" className="max-w-md">
          {error}
        </Notice>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setError(null);
            setRetry((n) => n + 1);
          }}
          className="h-8 rounded-md border border-line-strong bg-surface px-3 text-[12.5px] text-ink transition-colors hover:bg-surface-mute"
        >
          重试
        </button>
      </div>
    );
  }

  const items = data?.children ?? [];
  if (!items.length) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-surface px-6 text-center text-[12px] text-faint">
        暂时没有可绘制的全国省级边界数据。
      </div>
    );
  }
  const drillableCodes = new Set(items.filter((c) => !!getNode(c.code)).map((c) => c.code));
  return (
    <RegionMapCanvas
      items={items}
      parentCenter={null}
      parentName="全国"
      selectedCode={null}
      onSelect={() => {}}
      drillableCodes={drillableCodes}
      onDrill={(c) => go(c)}
      decor={data?.decor}
      labelOf={(it) => shortProvinceName(it.name)}
      avoidLabelOverlap
      hint="滚轮 / 双指缩放 · 拖动平移 · 点击省份进入"
      villages={[]}
      selectedTown={null}
      selectedVillageKey={null}
      onSelectVillage={() => {}}
      showVillages={false}
      showLabels
    />
  );
}

function HomeView({ go }: { go: Go }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-canvas">
      <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
        <BrandBar />
        <div className="mt-3 max-w-xl">
          <SearchBox onPick={(c) => go(c)} />
        </div>
        <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-muted">
          在地图上点任一省份直接进入它的地市,再逐级下钻到县、乡镇;也可以用搜索直接定位到任意省 / 市 / 县。例如
          <b className="font-medium text-ink">云南省 → 红河哈尼族彝族自治州 → 建水县</b>
          ,能看到 14 个乡镇的边界、中心与 156 个村委会/社区的位置,乡镇点选后标出到县城中心的直线距离与方位并列出村点位。
        </p>
        <div className="mt-4 grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_280px]">
          <section
            aria-label="全国省级行政区划地图"
            className="relative h-[58vh] min-h-[340px] max-h-[430px] overflow-hidden rounded-xl border border-line bg-surface lg:h-[620px] lg:max-h-none"
          >
            <NationMapPanel go={go} />
          </section>
          <aside className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface lg:h-[620px]">
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <h2 className="text-[11.5px] font-medium uppercase tracking-wider text-faint">按省份浏览</h2>
              <span className="text-[11px] text-faint">{PROVINCE_CARDS.length} 个省级单位</span>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-1 overflow-y-auto p-1.5 sm:grid-cols-3 lg:grid-cols-1">
              {PROVINCE_CARDS.map(({ node: p, children }) => (
                <button
                  key={p.code}
                  type="button"
                  onClick={() => go(p.code)}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-mute"
                >
                  <span className="truncate text-[13px] font-medium text-ink">{p.name}</span>
                  <span className="shrink-0 text-[11px] text-faint">{children} 个下级</span>
                </button>
              ))}
            </div>
          </aside>
        </div>
        <p className="mt-5 max-w-3xl text-[11.5px] leading-relaxed text-faint">
          数据来源:全国省级、省 / 市 / 县边界与中心来自阿里云 DataV.GeoAtlas(含九段线要素);乡镇边界与村点位来自锐多宝(map.ruiduobao.com)的县级批量包,村级只有点位没有村界。
          所有边界与点位仅供出行、跑线等日常规划参考,不作为行政区划、权属或测绘依据。
        </p>
      </div>
    </div>
  );
}

/* ───────────────────────── 当前行政单位视图 ───────────────────────── */

function NodeView({ code, go }: { code: string; go: Go }) {
  const node: CatalogNode = getNode(code)!;

  const [data, setData] = useState<AreaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const [selected, setSelected] = useState<string | null>(null);
  const [selectedVillage, setSelectedVillage] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [sortBy, setSortBy] = useState<"code" | "distance">("code");
  const [showVillages, setShowVillages] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  // 拉取当前单位的下级边界
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/region/area?code=${encodeURIComponent(code)}`, { signal: ctrl.signal })
      .then(async (res) => {
        const j = (await res.json().catch(() => null)) as unknown;
        if (!res.ok) {
          const msg =
            j && typeof j === "object" && "error" in j && typeof j.error === "string"
              ? j.error
              : `加载失败(HTTP ${res.status})`;
          throw new Error(msg);
        }
        return j as AreaResponse;
      })
      .then((j) => {
        if (!ctrl.signal.aborted) {
          setData(j);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "加载失败");
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [code, retry]);

  const path = pathOf(code);
  const items = data?.children ?? [];
  const hasVillages = (data?.villages.length ?? 0) > 0;

  const rows = items.map((child) => ({
    child,
    dist: distanceKm(node.center, child.center),
    bearing: bearingDeg(node.center, child.center),
  }));
  if (sortBy === "distance") rows.sort((a, b) => a.dist - b.dist);

  const q = filter.trim();
  const filteredRows = q ? rows.filter((r) => r.child.name.includes(q)) : rows;

  const selectedChild: DivisionChild | null = selected
    ? items.find((c) => c.code === selected) ?? null
    : null;
  const selectedMeta =
    selectedChild !== null
      ? {
          dist: distanceKm(node.center, selectedChild.center),
          bearing: bearingDeg(node.center, selectedChild.center),
        }
      : null;

  const selectedVillages =
    selectedChild && selectedChild.level === "town"
      ? (data?.villages ?? []).filter((v) => v.town === selectedChild.name)
      : [];
  const filteredVillages = q ? selectedVillages.filter((v) => v.name.includes(q)) : selectedVillages;

  const childUnit =
    items.length > 0
      ? items[0]!.level === "city"
        ? "地市"
        : items[0]!.level === "county"
          ? "区县"
          : "乡镇"
      : "下级";
  const drillable = (c: DivisionChild) => c.level !== "town" && !!getNode(c.code);
  const drillableCodes = new Set(items.filter(drillable).map((c) => c.code));

  const selectChild = (c: string | null) => {
    setSelected(c);
    setSelectedVillage(null);
    setFilter("");
  };

  const breadcrumb = (
    <nav aria-label="位置" className="flex flex-wrap items-center gap-1 text-[12px] leading-5 text-muted">
      <button type="button" onClick={() => go(null)} className="transition-colors hover:text-ink">
        全国
      </button>
      {path.map((n) => (
        <span key={n.code} className="flex items-center gap-1">
          <CaretRight size={10} className="text-faint" />
          <button
            type="button"
            onClick={() => n.code !== code && go(n.code)}
            className={cn(
              "max-w-[15rem] truncate transition-colors",
              n.code === code ? "font-medium text-ink" : "hover:text-ink",
            )}
          >
            {n.name}
          </button>
        </span>
      ))}
    </nav>
  );

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 bg-canvas md:h-dvh md:flex-none md:grid-cols-[360px_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)] md:overflow-hidden">
      {/* 顶栏 + 搜索 + 面包屑 */}
      <div className="border-b border-line px-3 pb-2.5 pt-3 md:col-start-1 md:row-start-1 md:border-r">
        <BrandBar />
        <div className="mt-2.5">
          <SearchBox onPick={(c) => go(c)} />
        </div>
        <div className="mt-2">{breadcrumb}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-faint">
          <span>{node.name}</span>
          {data && (
            <span>
              · {items.length} 个{childUnit}
            </span>
          )}
          {hasVillages && <span>· {data!.villages.length} 个村 / 社区点位</span>}
        </div>
      </div>

      {/* 地图 */}
      <div className="relative h-[54vh] min-h-[340px] overflow-hidden md:col-start-2 md:row-span-2 md:row-start-1 md:h-auto md:min-h-0">
        {loading ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-surface px-6 text-center">
            <Spinner className="h-5 w-5 text-muted" />
            <div className="text-[13px] text-muted">正在加载 {node.name} 的下级边界…</div>
            {node.level === 2 && (
              <div className="max-w-sm text-[11.5px] leading-relaxed text-faint">
                首次打开某个县时,需要从数据源现场生成县内的乡镇边界与村点位(一般 10–30 秒),之后会被缓存,再次打开就很快了。
              </div>
            )}
          </div>
        ) : error ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-surface px-6 text-center">
            <Notice tone="error" className="max-w-md">
              {error}
            </Notice>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  setRetry((n) => n + 1);
                }}
                className="h-8 rounded-md border border-line-strong bg-surface px-3 text-[12.5px] text-ink transition-colors hover:bg-surface-mute"
              >
                重试
              </button>
              <button
                type="button"
                onClick={() => go(path.length > 1 ? path[path.length - 2]!.code : null)}
                className="h-8 rounded-md px-3 text-[12.5px] text-muted transition-colors hover:text-ink"
              >
                返回上一级
              </button>
            </div>
          </div>
        ) : data && items.length > 0 ? (
          <RegionMapCanvas
            items={items}
            parentCenter={node.center}
            parentName={node.name}
            selectedCode={selected}
            onSelect={selectChild}
            drillableCodes={drillableCodes}
            onDrill={(c) => go(c)}
            onBack={() => go(path.length > 1 ? path[path.length - 2]!.code : null)}
            backLabel={path.length > 1 ? path[path.length - 2]!.name : "全国"}
            villages={data.villages}
            selectedTown={selectedChild && selectedChild.level === "town" ? selectedChild.name : null}
            selectedVillageKey={selectedVillage}
            onSelectVillage={(k) => setSelectedVillage(k)}
            showVillages={showVillages}
            showLabels={showLabels}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-surface px-6 text-center text-[12px] text-faint">
            这一级暂时没有可绘制的下级边界数据。
          </div>
        )}
      </div>

      {/* 列表 / 详情 */}
      <div className="min-h-0 overflow-y-auto border-t border-line md:col-start-1 md:row-start-2 md:border-r md:border-t-0">
        {selectedChild && selectedMeta ? (
          <div className="px-3 pb-5 pt-2.5">
            <button
              type="button"
              onClick={() => selectChild(null)}
              className="inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-ink"
            >
              <ArrowLeft size={12} />
              返回{childUnit}列表
            </button>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-ink">{selectedChild.name}</h2>
              <span
                className={cn(
                  "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium",
                  badgeCls(selectedChild.level),
                )}
              >
                {levelText(selectedChild.level)}
              </span>
            </div>
            <div className="mt-1 text-[11.5px] leading-relaxed text-faint">
              {path.map((n) => n.name).join(" / ")} / {selectedChild.name}
            </div>

            <dl className="mt-3 grid grid-cols-3 gap-2">
              <Stat label="面积" value={`${selectedChild.areaKm2} km²`} />
              <Stat
                label="距上级中心"
                value={formatDistance(selectedMeta.dist)}
                sub={`直线 · ${bearingLabel(selectedMeta.bearing)}方向`}
              />
              {selectedChild.level === "town" ? (
                <Stat
                  label="村 / 社区点位"
                  value={`${selectedVillages.length || selectedChild.villageCount || 0} 个`}
                  sub="仅点位,无村界"
                />
              ) : (
                <Stat label="下级" value={drillable(selectedChild) ? "可进入" : "—"} />
              )}
            </dl>

            <p className="mt-2 text-[11px] leading-relaxed text-faint">
              「{node.name}」的中心取政府驻地近似坐标,乡镇中心取多边形内部点(几何中心,不是乡镇政府驻地);距离为直线距离,不是道路里程。
            </p>

            {drillable(selectedChild) && (
              <button
                type="button"
                onClick={() => go(selectedChild.code)}
                className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1 rounded-md bg-ink px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-ink-soft"
              >
                进入 {selectedChild.name},继续下钻
              </button>
            )}

            {selectedChild.level === "town" && (
              <div className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11.5px] font-medium uppercase tracking-wider text-faint">村 / 社区点位</h3>
                  <input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="筛选村名…"
                    aria-label="筛选村名"
                    className="h-7 w-28 rounded-md border border-line bg-surface px-2 text-[11.5px] text-ink outline-none placeholder:text-faint focus:border-line-strong"
                  />
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-faint">
                  点位为村委会 / 社区居委会的大致位置(地理编码),不是村界;点击可在图上定位并标出到乡镇中心的直线距离。
                </p>
                {filteredVillages.length === 0 ? (
                  <p className="mt-2 text-[12px] text-faint">
                    {selectedVillages.length === 0 ? "暂无该乡镇的村级点位数据。" : "没有匹配的村。"}
                  </p>
                ) : (
                  <div className="mt-2 space-y-0.5">
                    {filteredVillages.map((v: VillagePoint) => {
                      const key = villageKey(v);
                      const isSel = key === selectedVillage;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSelectedVillage((prev) => (prev === key ? null : key))}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[12.5px] transition-colors",
                            isSel ? "bg-acc-orange-bg font-medium text-acc-orange-fg" : "text-ink hover:bg-surface-mute",
                          )}
                        >
                          <span className="truncate">{v.name}</span>
                          <span className="shrink-0 text-[11px] text-faint">
                            {formatDistance(distanceKm(selectedChild.center, [v.lon, v.lat]))}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 px-3 pt-2.5">
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`筛选${childUnit}…`}
                aria-label={`筛选${childUnit}`}
                className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none placeholder:text-faint focus:border-line-strong"
              />
              <div className="flex shrink-0 overflow-hidden rounded-md border border-line">
                <button
                  type="button"
                  onClick={() => setSortBy("code")}
                  className={cn(
                    "h-8 px-2 text-[11.5px] transition-colors",
                    sortBy === "code" ? "bg-ink text-white" : "bg-surface text-muted hover:text-ink",
                  )}
                >
                  编码
                </button>
                <button
                  type="button"
                  onClick={() => setSortBy("distance")}
                  className={cn(
                    "h-8 px-2 text-[11.5px] transition-colors",
                    sortBy === "distance" ? "bg-ink text-white" : "bg-surface text-muted hover:text-ink",
                  )}
                >
                  距中心
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pb-2 pt-2 text-[11.5px] text-muted">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showLabels}
                  onChange={(e) => setShowLabels(e.target.checked)}
                  className="accent-[var(--color-ink)]"
                />
                标注名称
              </label>
              {hasVillages && (
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={showVillages}
                    onChange={(e) => setShowVillages(e.target.checked)}
                    className="accent-[var(--color-ink)]"
                  />
                  显示村点位
                </label>
              )}
            </div>
            <div className="space-y-0.5 px-2 pb-3">
              {filteredRows.length === 0 && (
                <p className="px-2 py-3 text-[12px] text-faint">没有匹配的{childUnit}</p>
              )}
              {filteredRows.map(({ child, dist, bearing }) => (
                <button
                  key={child.code}
                  type="button"
                  onClick={() => selectChild(child.code)}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                    selected === child.code ? "bg-acc-blue-bg/70" : "hover:bg-surface-mute",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-medium",
                      badgeCls(child.level),
                    )}
                  >
                    {levelText(child.level)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-ink">{child.name}</span>
                    <span className="mt-0.5 block text-[11px] text-faint">
                      {child.areaKm2} km² · 距中心 {formatDistance(dist)} · {bearingLabel(bearing)}
                      {typeof child.villageCount === "number" && child.villageCount > 0
                        ? ` · ${child.villageCount} 个村`
                        : ""}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        <p className="px-3 pb-4 pt-1 text-[11px] leading-relaxed text-faint">
          {data?.note && <span className="block pb-1 text-muted">{data.note}</span>}
          {data?.source === "ruiduobao"
            ? "县以下数据来自锐多宝(map.ruiduobao.com)批量包,乡镇边界约 2020 年,村为点位(高德地理编码),仅供学习与出行规划参考。"
            : "边界与中心来自阿里云 DataV.GeoAtlas,仅供出行规划参考,不作为行政区划或测绘依据。"}
        </p>
      </div>
    </div>
  );
}
