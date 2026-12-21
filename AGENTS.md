<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project notes (toolkit)

- 这是一个工具合集(部署于 https://toolkit-flax.vercel.app ),当前有“LLM 实验室”(`/tools/llm-lab`)、流程图(`/tools/loop-engineering`)、「DFT 听音室」(`/tools/dft-lab`)、「行政区划图册」(`/tools/region-map`)与「目录对比同步」(`/tools/dir-diff`,依赖本机文件系统,仅本地可用,线上有降级提示,见 `app/tools/dir-diff/page.tsx` 的 hosted 判断)。更多工具照 `app/tools/<name>` + `components/<name>/` 的既有模式新增。旅居气候模块已迁出为独立 PWA 项目 `C:/github/climate`,不在本仓库。
- 行政区划图册：`lib/regionmap/catalog.ts` 是全国省市县目录(自动生成,勿手改;`node scripts/build-region-catalog.mjs` 从 DataV 重建);`app/api/region/area?code=` 按 6 位区划码取下级,`code=100000` 返回全国 34 个省级单位(含 `decor` 九段线),省/市/县走 DataV `{code}_full.json`,县走锐多宝县级批量 zip(不设区市回退 city 批量),`lib/regionmap/server/zip.ts` 为自写 ZIP 解析,返回前做 DP 简化到 4 位小数(约 11m);前端 `components/regionmap/` 自绘 SVG(首页 `NationMapPanel` 全国地图,`RegionMapCanvas` 缩放平移/点击下钻/标注避让),当前单位存于 `?code=` 且以 `key={code}` 整体重挂载来复位状态。村只有点位(高德地理编码)没有村界,数据仅供学习与出行规划参考、不得商用。
- 课程式教学模块复用 `components/lesson/`(LessonLayout.tsx 的 Shell/Step/DemoTray/CodeBlock/Formula/Question 与 ProblemStrip.tsx);纯算法逻辑放 `lib/<name>/` 并在客户端组件里 import。DFT 的教科书全部是“探针点积”(乘起来再求和),见 `lib/dft/dft.ts`;SVG 图表(波形/乘积柱/频谱)在 `components/dft/plot.tsx`。
- 包管理器为 pnpm。Tailwind CSS 4(`@import "tailwindcss"` + `@theme inline`),设计 token 全部定义在 `app/globals.css` 顶部(ink/muted/faint/line/canvas/surface + acc-*,含暗色媒体查询),UI 一律用这些语义类,不写死颜色。
- 客户端常用件在 `components/ui.tsx`(Button/IconButton/Toggle/Modal/Notice/StatusBadge/ProgressBar/Spinner 等);磷酸图标统一从 `@phosphor-icons/react/dist/ssr` 导入(客户端组件)。
- 目录对比工具为 API 直连本机文件系统(非数据库);进度用 NDJSON 流式(`app/api/dirdiff/compare`),客户端在 `lib/dirdiff/client.ts` 里逐行解析。平台差异点:Windows/win32 路径前缀(\\?\ 与大小写不敏感)在 `lib/dirdiff/server/fsutils.ts` 与 `compare.ts`。
- git 分支 / 标签切换走 `app/api/dirdiff/git`(status/checkout):ref 白名单正则 `^[A-Za-z0-9._/+-]+$` 且拒绝 `-`/`..` 开头,git 一律 `execFile` + `-C`,不经 shell。结果区为 A/B 两栏树 `components/dirdiff/ResultPanes.tsx`(客户端派生祖先目录)。
- 用户运行在 Windows,命令验证请用 `pnpm lint` 与 `pnpm build`。
