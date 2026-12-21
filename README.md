# 工具箱 (toolkit)

手写的交互式小工具合集——不堆功能,每个工具都围绕一个原理或一个问题,打开浏览器就能玩。

▶ **[在线体验](https://toolkit-flax.vercel.app)** ｜ [设计取舍](DESIGN.md)

[![CI](https://github.com/wy2010344/toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/wy2010344/toolkit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

![LLM 实验室](docs/llm-lab.png)

## 工具一览

| 工具 | 做什么 | 技术看点 | 在线可玩 |
| --- | --- | --- | --- |
| [LLM 实验室](https://toolkit-flax.vercel.app/tools/llm-lab) | 8 节课从零手写一个微型 LLM,走完分词 → 注意力 → 训练 → 生成的完整原理 | 纯 TypeScript 真·梯度下降(loss 真实下降),注意力热力图、可插拔架构模块、术语表 | ✅ |
| [DFT 听音室](https://toolkit-flax.vercel.app/tools/dft-lab) | 不背公式,用可跑的例程和声音理解离散傅里叶变换 | "探针点积"实现、波形 / 乘积柱 / 频谱联动 SVG、Web Audio 可听化 | ✅ |
| [Loop Engineering 流程图](https://toolkit-flax.vercel.app/tools/loop-engineering) | 人机闭环工程模型的流程图 | 源码即图,改 Mermaid 文本即时重绘 | ✅ |
| [行政区划图册](https://toolkit-flax.vercel.app/tools/region-map) | 首页全国省级地图(含九段线),点任一省份直接下钻,再逐级到市 / 县 / 乡镇与村点位;点选乡镇标出到上级中心的直线距离与方位并列出下辖村(例:[建水县 14 个乡镇](https://toolkit-flax.vercel.app/tools/region-map?code=532524)) | 服务端代理 + 简化边界 GeoJSON(全国 460KB、建水县 60KB)、自绘 SVG 缩放平移与标注避让、运行时 ZIP 解析、全国省市县目录离线搜索 | ✅ |
| [目录对比同步](https://toolkit-flax.vercel.app/tools/dir-diff) | 逐文件哈希对比两个目录,diff 查看,按方向同步 | NDJSON 流式进度、size 短路 + 流式 SHA-1、dry-run 同步计划、git 分支切换 | ⚠️ 仅本地 |

![DFT 听音室](docs/dft-lab.png)

## 本地运行

```bash
pnpm install
pnpm dev
```

打开 http://localhost:3000。

- 除「目录对比同步」外,所有工具都是纯浏览器端实现,无需任何后端;
- 「目录对比同步」需要访问本机文件系统与 git,在线部署时界面会明确提示,请本地使用;
- 「行政区划图册」的全国省级(含九段线)/ 省 / 市 / 县边界来自阿里云 DataV.GeoAtlas(`code=100000` 即全国省级),县以下的乡镇边界与村点位来自锐多宝(map.ruiduobao.com)的公开批量包,由 `app/api/region/area` 服务端代理、简化并缓存(上游首次生成某个县的数据可能要 10–30 秒,之后走缓存)。数据仅供学习与出行规划参考,不作为行政区划或测绘依据。

## 技术栈

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · cmdk · mermaid · highlight.js

## 结构速览

```
app/
  page.tsx                 工具入口
  tools/<name>/page.tsx    各工具页
  api/dirdiff/*            目录对比的本机文件 API(NDJSON 流式)
  api/region/area          行政区划边界的服务端代理(DataV + 锐多宝 ZIP 解析、简化、缓存)
components/
  lesson/                  课程式教学壳(LessonLayout: Shell / Step / Formula / Question)
  llm/ dft/ loop/ dirdiff/ regionmap/   各工具的客户端实现
lib/
  llm/ dft/   纯算法,与 UI 解耦,可独立通读
  dirdiff/                 目录对比的共享类型与服务端实现(walk / hash / sync)
  regionmap/               行政目录(自动生成)、几何计算、服务端加载与 ZIP 解析
scripts/
  build-region-catalog.mjs 从 DataV 重新生成 lib/regionmap/catalog.ts(全国省市县目录)
DESIGN.md                  每个工具的关键设计取舍
```

## License

[MIT](LICENSE)
