import { Suspense } from "react";
import type { Metadata } from "next";
import { RegionMapApp } from "@/components/regionmap/RegionMapApp";

export const metadata: Metadata = {
  title: "行政区划图册",
  description:
    "全国省、市、县到乡镇的行政区划边界与中心地图:逐级下钻看边界、驻地与村点位,点选查看直线距离与方位。",
};

export default function RegionMapPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center bg-canvas text-[12px] text-faint">
          行政区划图册加载中…
        </div>
      }
    >
      <RegionMapApp />
    </Suspense>
  );
}
