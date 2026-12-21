import { NextResponse } from "next/server";
import { getNode } from "@/lib/regionmap/catalog";
import { HttpError, loadArea } from "@/lib/regionmap/server/region";

/** 县以下要现场下载并解压批量包,给 Vercel 函数多留一点时间。 */
export const maxDuration = 60;
export const runtime = "nodejs";

export async function GET(request: Request) {
  const code = (new URL(request.url).searchParams.get("code") ?? "").trim();
  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json({ error: "行政区划码应为 6 位数字" }, { status: 400 });
  }
  if (code !== "100000" && !getNode(code)) {
    return NextResponse.json({ error: "没有找到这个行政区划编码" }, { status: 404 });
  }

  try {
    const data = await loadArea(code);
    return NextResponse.json(data, {
      headers: {
        // 浏览器与 CDN 都可缓存一天,后台一周内静默刷新
        "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: `区划数据加载失败:${(err as Error).message}` },
      { status: 502 },
    );
  }
}
