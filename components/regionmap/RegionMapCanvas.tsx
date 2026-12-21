/**
 * 行政区划边界地图(纯 SVG 自绘,无地图库、无在线瓦片)。
 * 支持滚轮 / 双指缩放、拖动平移、点击可下钻区域直接进入下一级、
 * 点击乡镇选中并查看村点位;选中某个下级时,从上级中心画一条直线并标注直线距离与方位。
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import type { DivisionChild, LngLat, MultiPolygon, VillagePoint } from "@/lib/regionmap/types";
import {
  bearingDeg,
  bearingLabel,
  boundsOf,
  distanceKm,
  formatDistance,
  villageKey,
} from "@/lib/regionmap/geo";
import { cn } from "@/components/ui";

const MIN_K = 1;
const MAX_K = 12;

interface Props {
  items: DivisionChild[];
  /** 上级中心;为空时不画上级中心点与连线(如全国地图没有上级) */
  parentCenter?: LngLat | null;
  parentName: string;
  selectedCode: string | null;
  onSelect: (code: string | null) => void;
  /** 可继续下钻的区域编码:点击直接进入下一级;其余区域点击为选中(如乡镇查看村点) */
  drillableCodes: ReadonlySet<string>;
  onDrill: (code: string) => void;
  /** 地图左上角的返回上一级(回全国或上级);不传则不显示 */
  onBack?: () => void;
  backLabel?: string;
  /** 仅全国视图:九段线等装饰几何,不参与交互 */
  decor?: MultiPolygon;
  /** 地图标注显示名(默认全名;全国视图可缩写省名避免标签拥挤) */
  labelOf?: (item: DivisionChild) => string;
  /** 标注拥挤时自动避让:面积大的优先,依次试下 / 上 / 右 / 左四个位置,都放不下才省略 */
  avoidLabelOverlap?: boolean;
  /** 底部操作提示 */
  hint?: string;
  villages: VillagePoint[];
  /** 当前选中的乡镇名:用于高亮它下辖的村点并显示村名 */
  selectedTown: string | null;
  selectedVillageKey: string | null;
  onSelectVillage: (key: string | null) => void;
  showVillages: boolean;
  showLabels: boolean;
}

type Project = (p: [number, number]) => [number, number];

function polysToPath(polys: MultiPolygon, project: Project): string {
  let d = "";
  for (const poly of polys) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length; i++) {
        const [x, y] = project(ring[i]!);
        d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      d += "Z";
    }
  }
  return d;
}

function niceScale(pxPerKm: number): { km: number; px: number; label: string } {
  const targetPx = 86;
  const raw = targetPx / pxPerKm; // km
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-4))));
  const candidates = [1, 2, 5, 10].map((m) => m * pow);
  let km = candidates[0]!;
  for (const c of candidates) if (c <= raw) km = c;
  const label = km >= 1 ? `${km >= 10 ? Math.round(km) : km} km` : `${Math.round(km * 1000)} m`;
  return { km, px: km * pxPerKm, label };
}

export function RegionMapCanvas({
  items,
  parentCenter = null,
  parentName,
  selectedCode,
  onSelect,
  drillableCodes,
  onDrill,
  onBack,
  backLabel = "上一级",
  decor,
  labelOf,
  avoidLabelOverlap = false,
  hint = "滚轮 / 双指缩放 · 拖动平移 · 点击区域下钻",
  villages,
  selectedTown,
  selectedVillageKey,
  onSelectVillage,
  showVillages,
  showLabels,
}: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  // 容器尺寸变化时重算投影
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => {
    if (size.w < 20 || size.h < 20 || !items.length) return null;
    const b = boundsOf(items.map((it) => it.polys));
    if (!b) return null;
    const midLat = (b.minLat + b.maxLat) / 2;
    const midLon = (b.minLon + b.maxLon) / 2;
    const cos = Math.cos((midLat * Math.PI) / 180);
    const spanX = Math.max(1e-5, (b.maxLon - b.minLon) * cos);
    const spanY = Math.max(1e-5, b.maxLat - b.minLat);
    const padX = Math.max(24, size.w * 0.055);
    const padY = Math.max(26, size.h * 0.075);
    const scale = Math.min((size.w - padX * 2) / spanX, (size.h - padY * 2) / spanY);
    const project: Project = ([lon, lat]) => [
      size.w / 2 + (lon - midLon) * cos * scale,
      size.h / 2 - (lat - midLat) * scale,
    ];
    return { project, pxPerKm: scale / 110.57 };
  }, [items, size]);

  const paths = useMemo(() => {
    if (!layout) return [];
    return items.map((it) => ({ code: it.code, d: polysToPath(it.polys, layout.project) }));
  }, [items, layout]);

  const selectedItem = selectedCode ? items.find((it) => it.code === selectedCode) ?? null : null;
  const selectedLine = useMemo(() => {
    if (!selectedItem || !layout || !parentCenter) return null;
    const km = distanceKm(parentCenter, selectedItem.center);
    const bearing = bearingDeg(parentCenter, selectedItem.center);
    const a = layout.project(parentCenter);
    const b = layout.project(selectedItem.center);
    return { km, bearing, a, b };
  }, [selectedItem, layout, parentCenter]);

  const decorPath = useMemo(
    () => (layout && decor && decor.length ? polysToPath(decor, layout.project) : ""),
    [decor, layout],
  );

  const townVillages = useMemo(
    () => (selectedTown ? villages.filter((v) => v.town === selectedTown) : []),
    [villages, selectedTown],
  );

  /* ───────────── 缩放 / 平移 ───────────── */

  const zoomAt = useCallback((px: number, py: number, factor: number) => {
    setView((v) => {
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
      const ratio = k / v.k;
      let tx = px - (px - v.tx) * ratio;
      let ty = py - (py - v.ty) * ratio;
      if (k <= 1.001) {
        tx = 0;
        ty = 0;
      }
      return { k, tx, ty };
    });
  }, []);

  const zoomBy = (factor: number) => {
    if (layout) zoomAt(size.w / 2, size.h / 2, factor);
  };

  // 原生 wheel 监听,才能 preventDefault(React 的 onWheel 是 passive)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, Math.exp(-ev.deltaY * 0.0018));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const pinchRef = useRef<{ dist: number; k: number; tx: number; ty: number; cx: number; cy: number } | null>(null);
  const movedRef = useRef(false);

  const localPoint = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const svg = svgRef.current;
    if (!svg) return;
    // 不能在 pointerdown 就 setPointerCapture:那会把随后的 click 重定向到 <svg>,
    // 多边形与村点的 onClick 永远收不到。等真正拖动或进入双指手势时再捕获。
    const p = localPoint(e.clientX, e.clientY);
    pointers.current.set(e.pointerId, p);
    movedRef.current = false;
    if (pointers.current.size === 1) {
      const v = viewRef.current;
      dragRef.current = { x: p.x, y: p.y, tx: v.tx, ty: v.ty };
      pinchRef.current = null;
    } else if (pointers.current.size === 2) {
      for (const pointerId of pointers.current.keys()) {
        try {
          svg.setPointerCapture(pointerId);
        } catch {
          // 合成事件可能没有活动指针,忽略
        }
      }
      const [a, b] = [...pointers.current.values()];
      const v = viewRef.current;
      pinchRef.current = {
        dist: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1,
        k: v.k,
        tx: v.tx,
        ty: v.ty,
        cx: (a!.x + b!.x) / 2,
        cy: (a!.y + b!.y) / 2,
      };
      dragRef.current = null;
      movedRef.current = true;
      setHover(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = localPoint(e.clientX, e.clientY);
    pointers.current.set(e.pointerId, p);

    if (pointers.current.size >= 2 && pinchRef.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1;
      const st = pinchRef.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, (st.k * dist) / st.dist));
      const ratio = k / st.k;
      let tx = st.cx - (st.cx - st.tx) * ratio;
      let ty = st.cy - (st.cy - st.ty) * ratio;
      if (k <= 1.001) {
        tx = 0;
        ty = 0;
      }
      setView({ k, tx, ty });
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;
    const dx = p.x - drag.x;
    const dy = p.y - drag.y;
    if (!movedRef.current) {
      if (Math.hypot(dx, dy) <= 4) return;
      movedRef.current = true;
      setHover(null);
      try {
        svgRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // 忽略
      }
    }
    if (viewRef.current.k <= 1.001) return;
    setView((v) => ({ k: v.k, tx: drag.tx + dx, ty: drag.ty + dy }));
  };

  const endPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      dragRef.current = null;
      pinchRef.current = null;
    } else if (pointers.current.size === 1) {
      pinchRef.current = null;
      const [only] = [...pointers.current.values()];
      const v = viewRef.current;
      dragRef.current = { x: only!.x, y: only!.y, tx: v.tx, ty: v.ty };
    }
  };

  /* ───────────── 渲染 ───────────── */

  const scale = layout ? niceScale(layout.pxPerKm * view.k) : null;
  const parentPt = layout && parentCenter ? layout.project(parentCenter) : null;
  const showVillageLabels = view.k >= 1.7 || townVillages.length <= 10;

  // 标注避让:屏幕坐标下测算文字框,先到先得(National / 密集视图用)
  const labelPlacement = (() => {
    if (!layout || !avoidLabelOverlap) return null;
    type Place = { dx: number; dy: number; anchor: "middle" | "start" | "end" };
    const placed: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const map = new Map<string, Place>();
    const order = [...items].sort((a, b) => b.areaKm2 - a.areaKm2);
    for (const it of order) {
      const [x, y] = layout.project(it.center);
      const sx = x * view.k + view.tx;
      const sy = y * view.k + view.ty;
      const text = labelOf ? labelOf(it) : it.name;
      const w = text.length * 11.5 + 4;
      const candidates: { place: Place; rect: [number, number, number, number] }[] = [
        { place: { dx: 0, dy: 14, anchor: "middle" }, rect: [sx - w / 2, sy + 3, sx + w / 2, sy + 17] },
        { place: { dx: 0, dy: -9, anchor: "middle" }, rect: [sx - w / 2, sy - 21, sx + w / 2, sy - 7] },
        { place: { dx: 8, dy: 4, anchor: "start" }, rect: [sx + 8, sy - 7, sx + 8 + w, sy + 7] },
        { place: { dx: -8, dy: 4, anchor: "end" }, rect: [sx - 8 - w, sy - 7, sx - 8, sy + 7] },
      ];
      for (const c of candidates) {
        const [x1, y1, x2, y2] = c.rect;
        if (placed.some((r) => x1 < r.x2 && x2 > r.x1 && y1 < r.y2 && y2 > r.y1)) continue;
        placed.push({ x1, y1, x2, y2 });
        map.set(it.code, c.place);
        break;
      }
    }
    return map;
  })();

  // 悬停提示:跟随区域中心,在缩放/平移后换算成屏幕坐标
  const hoverItem = hover ? items.find((it) => it.code === hover) ?? null : null;
  const hoverChip = hoverItem && layout
    ? (() => {
        const [x, y] = layout.project(hoverItem.center);
        return {
          left: Math.min(Math.max(x * view.k + view.tx, 82), Math.max(82, size.w - 82)),
          top: Math.max(46, y * view.k + view.ty - 14),
          drill: drillableCodes.has(hoverItem.code),
        };
      })()
    : null;

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-surface">
      {layout ? (
        <svg
          ref={svgRef}
          width={size.w}
          height={size.h}
          viewBox={`0 0 ${size.w} ${size.h}`}
          className="block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
          role="img"
          aria-label={`${parentName}下辖 ${items.length} 个行政单位的边界地图`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onClick={(e) => {
            if (e.target === e.currentTarget && !movedRef.current) onSelect(null);
          }}
        >
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
            {paths.map(({ code, d }) => {
              const it = items.find((c) => c.code === code)!;
              const sel = code === selectedCode;
              const hov = hover === code;
              const canDrill = drillableCodes.has(code);
              return (
                <path
                  key={code}
                  d={d}
                  fillRule="evenodd"
                  strokeWidth={sel ? 1.8 : 0.9}
                  vectorEffect="non-scaling-stroke"
                  className={cn(
                    "cursor-pointer transition-[fill] duration-150",
                    sel
                      ? "fill-acc-blue-bg stroke-acc-blue-fg"
                      : hov
                        ? "fill-acc-blue-bg stroke-line-strong"
                        : "fill-surface-mute stroke-line-strong",
                  )}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (movedRef.current) return;
                    if (canDrill) onDrill(code);
                    else onSelect(sel ? null : code);
                  }}
                  onPointerEnter={() => setHover(code)}
                  onPointerLeave={() => setHover((h) => (h === code ? null : h))}
                >
                  <title>{`${it.name} · ${it.areaKm2} km² · ${canDrill ? "点击进入" : "点击查看"}`}</title>
                </path>
              );
            })}

            {/* 九段线等装饰(仅全国视图) */}
            {decorPath && (
              <path d={decorPath} fillRule="evenodd" className="pointer-events-none fill-ink" opacity={0.75} />
            )}

            {/* 村 / 社区点位 */}
            {showVillages && villages.length > 0 && (
              <g>
                {villages.map((v) => {
                  const key = villageKey(v);
                  const [x, y] = layout.project([v.lon, v.lat]);
                  const inTown = selectedTown !== null && v.town === selectedTown;
                  const isSel = key === selectedVillageKey;
                  const r = isSel ? 4.2 : inTown ? 2.8 : 1.9;
                  return (
                    <g key={key}>
                      <circle
                        cx={x}
                        cy={y}
                        r={Math.max(r, 5) / view.k}
                        fill="transparent"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (movedRef.current) return;
                          onSelectVillage(isSel ? null : key);
                        }}
                      />
                      <circle
                        cx={x}
                        cy={y}
                        r={r / view.k}
                        pointerEvents="none"
                        strokeWidth={(isSel ? 1.4 : 0) / view.k}
                        className={cn(
                          isSel
                            ? "fill-acc-orange-fg stroke-surface"
                            : inTown
                              ? "fill-acc-orange-fg"
                              : "fill-acc-green-fg",
                        )}
                        fillOpacity={isSel ? 1 : inTown ? 0.95 : 0.55}
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* 村名:选中的乡镇 + 放大到 1.7× 才显示,避免全图糊成一片;当前选中的村始终显示 */}
            {showVillages && selectedTown && (showVillageLabels || selectedVillageKey) && (
              <g className="pointer-events-none">
                {townVillages.map((v) => {
                  const key = villageKey(v);
                  const isSel = key === selectedVillageKey;
                  if (!isSel && (!showLabels || !showVillageLabels)) return null;
                  const [x, y] = layout.project([v.lon, v.lat]);
                  return (
                    <g key={key} transform={`translate(${x} ${y}) scale(${1 / view.k})`}>
                      <text
                        y={13}
                        textAnchor="middle"
                        fontSize={isSel ? 11.5 : 10.5}
                        fontWeight={isSel ? 600 : 500}
                        strokeWidth={3}
                        strokeLinejoin="round"
                        style={{ paintOrder: "stroke" }}
                        className={isSel ? "stroke-surface fill-acc-orange-fg" : "stroke-surface fill-ink"}
                      >
                        {v.name}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* 选中项的连线与距离标注 */}
            {selectedLine && selectedItem && (
              <g className="pointer-events-none">
                <line
                  x1={selectedLine.a[0]}
                  y1={selectedLine.a[1]}
                  x2={selectedLine.b[0]}
                  y2={selectedLine.b[1]}
                  strokeWidth={1.8}
                  strokeDasharray="5 4"
                  vectorEffect="non-scaling-stroke"
                  className="stroke-acc-orange-fg"
                />
                <g
                  transform={`translate(${(selectedLine.a[0] + selectedLine.b[0]) / 2} ${
                    (selectedLine.a[1] + selectedLine.b[1]) / 2
                  }) scale(${1 / view.k})`}
                >
                  <text
                    y={-7}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={600}
                    strokeWidth={3.5}
                    strokeLinejoin="round"
                    style={{ paintOrder: "stroke" }}
                    className="stroke-surface fill-acc-orange-fg"
                  >
                    {`直线 ${formatDistance(selectedLine.km)} · ${bearingLabel(selectedLine.bearing)}`}
                  </text>
                </g>
              </g>
            )}

            {/* 上级中心(政府驻地近似坐标) */}
            {parentPt && (
              <g transform={`translate(${parentPt[0]} ${parentPt[1]}) scale(${1 / view.k})`} className="pointer-events-none">
                <circle r={7.5} fill="none" strokeWidth={1.3} className="stroke-ink" opacity={0.55} />
                <circle r={3.2} strokeWidth={1.5} className="fill-ink stroke-surface" />
                {showLabels && (
                  <text
                    y={-12}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    strokeWidth={3}
                    strokeLinejoin="round"
                    style={{ paintOrder: "stroke" }}
                    className="stroke-surface fill-muted"
                  >
                    {parentName}
                  </text>
                )}
              </g>
            )}

            {/* 下级中心与名称 */}
            {showLabels &&
              items.map((it) => {
                const [x, y] = layout.project(it.center);
                const sel = it.code === selectedCode;
                const place = labelPlacement?.get(it.code);
                if (labelPlacement && !place) return null;
                return (
                  <g
                    key={it.code}
                    transform={`translate(${x} ${y}) scale(${1 / view.k})`}
                    className="pointer-events-none"
                  >
                    <circle
                      r={sel ? 4.6 : 3.2}
                      strokeWidth={1.5}
                      className={sel ? "fill-acc-blue-fg stroke-surface" : "fill-ink stroke-surface"}
                    />
                    <text
                      x={place?.dx ?? 0}
                      y={place ? place.dy : sel ? 17 : 14}
                      textAnchor={place?.anchor ?? "middle"}
                      fontSize={sel ? 12.5 : 11.5}
                      fontWeight={sel ? 700 : 500}
                      strokeWidth={3.2}
                      strokeLinejoin="round"
                      style={{ paintOrder: "stroke" }}
                      className={cn("stroke-surface", sel ? "fill-acc-blue-fg" : "fill-ink")}
                    >
                      {labelOf ? labelOf(it) : it.name}
                    </text>
                  </g>
                );
              })}
          </g>
        </svg>
      ) : (
        <div className="flex h-full items-center justify-center text-[12px] text-faint">正在绘制边界…</div>
      )}

      {/* 悬停提示(名称 + 点击动作) */}
      {hoverItem && hoverChip && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[11px] leading-none text-white shadow-md"
          style={{ left: hoverChip.left, top: hoverChip.top }}
        >
          <span className="font-medium">{hoverItem.name}</span>
          <span className="ml-1.5 text-white/65">
            {hoverItem.areaKm2} km² · {hoverChip.drill ? "点击进入" : "点击查看"}
          </span>
        </div>
      )}

      {/* 返回上一级(点击地图下钻后随手返回) */}
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="absolute left-3 top-3 inline-flex h-8 max-w-[60%] items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-[12px] font-medium text-ink shadow-sm transition-colors hover:bg-surface-mute"
          aria-label={`返回${backLabel}`}
          title={`返回${backLabel}`}
        >
          <ArrowLeft size={13} className="shrink-0" />
          <span className="truncate">{backLabel}</span>
        </button>
      )}

      {/* 缩放控件 */}
      <div className="absolute right-3 top-3 flex flex-col gap-1">
        <button
          type="button"
          onClick={() => zoomBy(1.5)}
          disabled={view.k >= MAX_K - 0.001}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-[16px] leading-none text-ink shadow-sm transition-colors hover:bg-surface-mute disabled:opacity-40"
          aria-label="放大"
          title="放大"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1 / 1.5)}
          disabled={view.k <= MIN_K + 0.001}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-[16px] leading-none text-ink shadow-sm transition-colors hover:bg-surface-mute disabled:opacity-40"
          aria-label="缩小"
          title="缩小"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => setView({ k: 1, tx: 0, ty: 0 })}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-[10.5px] font-medium text-muted shadow-sm transition-colors hover:bg-surface-mute hover:text-ink"
          aria-label="回到全览"
          title="回到全览"
        >
          适应
        </button>
      </div>

      {/* 比例尺 */}
      {scale && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-line bg-surface/90 px-2 py-1 shadow-sm">
          <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-muted">
            <span>0</span>
            <span>{scale.label}</span>
          </div>
          <div className="h-[3px] border-x border-b border-ink/70" style={{ width: Math.round(scale.px) }} />
        </div>
      )}

      <div className="pointer-events-none absolute bottom-3 right-3 hidden rounded-md bg-surface/85 px-2 py-1 text-[10.5px] text-faint sm:block">
        {hint}
      </div>
    </div>
  );
}
