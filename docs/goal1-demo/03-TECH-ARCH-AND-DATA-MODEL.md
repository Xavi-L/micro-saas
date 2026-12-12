# 03 — 技术架构、内存管线与数据模型冻结（Tech Architecture & Data Model）

> **所属文档集**：PackSKU（目标 1 Demo）  
> **版本**：`v1.0-frozen`（2026-12-12）  
> **本地已核验工具链**：Node `v24.3.0`（要求 `>= 20`）、npm `11.4.2`、git `2.39.5`

---

## 1. 技术栈冻结（Zero-Budget Static Web / PWA）

所有依赖均为 MIT / Apache-2.0 / ISC 开源包，零后端、零付费云服务、零 WASM 重型依赖：

| 层级 | 冻结选型 | 选型理由 |
|---|---|---|
| 构建与脚手架 | **Vite 6** + **React 19** + **TypeScript 5（strict）** | 启动与热更新极快，静态产物零成本部署。 |
| 样式与图标 | **Tailwind CSS v4**（`@tailwindcss/vite`）+ **lucide-react** | 零 `tailwind.config.js` 样板负担，高效率构建高密度工具型工作台。 |
| PWA 支持 | **vite-plugin-pwa** | 自动生成 Web App Manifest 与预缓存 Service Worker，满足离线本地 PWA 形态。 |
| 状态管理与撤销 | **zustand** + **immer** | 单向可序列化状态树，内置历史快照栈（支持最多 50 步 Undo/Redo）。 |
| 虚拟滚动 | **@tanstack/react-virtual** | 300 张图网格仅渲染视口内节点，保证 60fps 滚动。 |
| 拖拽排序 | **@dnd-kit/core** + **@dnd-kit/sortable** + **@dnd-kit/utilities** | Step 3 组内照片拖拽排序，原生兼顾指针与键盘无障碍。 |
| EXIF 解析 | **exifr** | 仅解析文件头部读取 `DateTimeOriginal` 与 `Orientation`，无需整图解码，300 张扫描 `< 300ms`。 |
| ZIP 打包 | **fflate** | 极速纯 JS ZIP 打包器，支持 **`level: 0`（STORE 无压缩模式）**，避免对已压缩 JPEG 做无意义的 Deflate 耗时与内存翻倍。 |
| 本地持久化 | **idb** | 轻量强类型 IndexedDB 封装，用于意外刷新恢复会话状态与原图 Blob。 |
| 自动化测试 | **vitest** + **@testing-library/react** + **@playwright/test** | 核心算法 100% 纯 TS 单元测试 + 真实浏览器 20-SKU/240-Photo E2E 验收。 |

---

## 2. 分层目录结构冻结

严格实行 **纯领域层（`src/core/`，零 DOM / 零 React 依赖）** 与 **浏览器 I/O 层（`src/services/`）**、**界面层（`src/ui/`）** 分离，确保核心分件、排序、清洗、留白计算与导出审计可独立在 Node/Vitest 下秒级验证。

```text
packsku/                          # 可直接置于仓库根目录或约定 app 目录（见下方说明）
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── playwright.config.ts
├── public/
│   ├── icon-192.png
│   └── icon-512.png
├── scripts/
│   └── generate-fixture.mjs      # 可选：离线生成 20-SKU / 240-Photo 磁盘测试集
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── index.css
│   ├── core/                     # 100% 纯 TypeScript，禁止 import react/dom
│   │   ├── config.ts             # 全局常量与未来商业化预留钩子
│   │   ├── types.ts              # 冻结核心数据模型定义
│   │   ├── sorting.ts            # EXIF 时间优先 + 自然文件名排序
│   │   ├── grouping.ts           # 统一规范 groups 状态机（分件/合并/移图/设主图）
│   │   ├── sku.ts                # SKU 列表解析、自动编号、OS 安全路径清洗、冲突检测
│   │   ├── aspectMath.ts         # 旋转后尺寸、1:1 & 3:4 零裁切留白矩形与 Safari 上限钳位
│   │   ├── integrity.ts          # 导出前守恒公式与阻断/提醒审计
│   │   └── csv.ts                # RFC 4180 安全 CSV 生成（manifest + photo_mapping）
│   ├── services/                 # 浏览器能力封装（Canvas / File / EXIF / ZIP / IDB）
│   │   ├── fileIngest.ts         # 拖拽文件夹递归读取、格式白名单过滤、EXIF 头部提取
│   │   ├── thumbnailPool.ts      # 并发受控（concurrency=4）缩略图生成与 ObjectURL 管理
│   │   ├── imageTransform.ts     # 按需单张高清旋转/留白渲染与即时释放 ImageBitmap
│   │   ├── zipExporter.ts        # 顺序逐张处理 + fflate STORE 打包 + 取消信号 + 进度回调
│   │   ├── sessionDb.ts          # IndexedDB 会话持久化与配额兜底
│   │   └── sampleGenerator.ts    # 20-SKU / 240-Photo 合成样本生成器（含标号/量尺/袋子卡）
│   ├── store/
│   │   └── useBatchStore.ts      # Zustand + Immer + Undo/Redo 历史栈
│   └── ui/
│       ├── layout/               # TopBar, Stepper, StatusBar, ShortcutModal
│       ├── step1-import/         # Dropzone, RecoveryBanner, SortToggle, SkuListPanel
│       ├── step2-split/          # SplitToolbar, VirtualThumbnailGrid, PhotoCard, ZoomLightbox
│       ├── step3-review/         # ItemSidebar, ItemWorkbench, MarkerInspector, AspectPreview
│       └── step4-export/         # IntegrityAuditCard, ExportSettings, ExportProgress, CompletionCard
└── tests/
    ├── unit/                     # src/core/* 全覆盖单元测试
    └── e2e/                      # Playwright 20-SKU / 240-Photo 闭环验收与 ZIP 解包断言
```

> **目录落位约定**：正式进入 M1 编码时，前端工程直接初始化在当前仓库根目录 `/Users/xavier/micro-saas`（与 `docs/` 和调研文档平级，保持单一仓库结构清晰），`package.json` 位于根目录。

---

## 3. 核心 TypeScript 数据模型冻结（`src/core/types.ts`）

采用 **单一事实来源（Single Source of Truth）**：所有有效照片索引存于 `photosById`，所有分组与组内顺序由 `groups: ItemGroup[]` 唯一定义，彻底杜绝 Step 2 与 Step 3 双状态不同步问题。

```ts
export type WorkflowStep = 'import' | 'split' | 'review' | 'export';

export type SortMode = 'exif-asc' | 'name-natural-asc';

export type SplitMode = 'marker-ends-item' | 'marker-starts-item';

export type PhotoRole = 'active' | 'marker' | 'discarded';

export type RotationDeg = 0 | 90 | 180 | 270;

export type AspectPreset = 'original' | '1:1' | '3:4';

export type AspectScope = 'all' | 'cover-only';

export type MaxEdgeOption = 2048 | 3000;

export interface PhotoAsset {
  id: string;                      // 稳定唯一 ID（如 crypto.randomUUID()）
  originalName: string;            // 原始文件名（如 IMG_0042.JPG）
  relativePath: string;            // 文件夹导入时的相对路径，单文件导入同 originalName
  mimeType: 'image/jpeg' | 'image/png';
  sizeBytes: number;
  lastModifiedMs: number;
  exifCapturedAtMs: number | null; // 来自 EXIF DateTimeOriginal，缺失为 null
  exifOrientation: number;         // 1..8，默认 1（浏览器 createImageBitmap 已支持自动应用）
  naturalWidth: number | null;     // 缩略图生成时顺带记录的原始方向校正后宽高
  naturalHeight: number | null;
  role: PhotoRole;                 // 'active' | 'marker' | 'discarded'
  rotation: RotationDeg;           // 用户手动额外施加的旋转角度（0/90/180/270）
  decodeError?: string;            // 若图片损坏无法解码时记录原因
}

export interface ItemGroup {
  id: string;                      // 稳定组 ID
  sku: string;                     // 用户输入或预填的原始 SKU（未清洗）
  photoIds: string[];              // 组内非 marker 照片 ID 有序列表（含 active 与 discarded，保持空间位置）
  markerPhotoId: string | null;    // 本件关联的标记图 ID（role 必为 'marker'）
  coverPhotoId: string | null;     // 必须指向 photoIds 中某张 role==='active' 的照片
  aspectOverride: AspectPreset | null;      // null 表示继承 batchConfig.defaultAspect
  aspectScopeOverride: AspectScope | null;  // null 表示继承 batchConfig.defaultAspectScope
}

export interface BatchExportConfig {
  defaultAspect: AspectPreset;          // 默认 'original'（用户可一键切换 '3:4' 或 '1:1'）
  defaultAspectScope: AspectScope;      // 默认 'all'
  maxEdgePx: MaxEdgeOption;             // 默认 2048
  jpegQuality: number;                  // 冻结 0.92
  padBackgroundHex: '#FFFFFF';          // 冻结纯白 '#FFFFFF'
}

export interface SkippedFileRecord {
  name: string;
  reason: 'unsupported-format' | 'empty-file' | 'read-error';
  extension: string;
}

export interface SessionMetrics {
  batchStartedAtMs: number | null;      // 导入完成首次进入工作流时间戳
  lastExportedAtMs: number | null;
  isSampleBatch: boolean;               // true 时 UI 与摘要强制标注 Sample Demo Data
}

export interface BatchStateSnapshot {
  sortMode: SortMode;
  splitMode: SplitMode;
  photosById: Record<string, PhotoAsset>;
  groups: ItemGroup[];
  exportConfig: BatchExportConfig;
  importedSkuList: string[];
}
```

### 商业化与配置预留（`src/core/config.ts`）

```ts
export const APP_CONFIG = {
  APP_NAME: 'PackSKU',
  RECOMMENDED_MAX_PHOTOS: 300,
  THUMBNAIL_MAX_EDGE_PX: 360,
  THUMBNAIL_JPEG_QUALITY: 0.75,
  THUMBNAIL_CONCURRENCY: 4,
  SAFARI_SAFE_MAX_PIXELS: 16_000_000, // 严格低于 Safari 16.7MP Canvas 硬上限
  DEFAULT_MAX_EDGE_PX: 2048 as const,
  EXPORT_JPEG_QUALITY: 0.92,
  UNDO_HISTORY_LIMIT: 50,
  // Demo 验证阶段不限制导出件数；商业化 v1.1 可改为 5
  FREE_EXPORT_ITEM_LIMIT: null as number | null,
} as const;
```

---

## 4. 300 张高分辨率照片内存安全管线冻结

300 张 iPhone / 单反原图按单张 4–6 MB 计，原始体积可达 **1.2–1.8 GB**。为杜绝标签页 OOM 或 Safari 白屏，必须严格遵守以下五条内存纪律：

### 4.1 原始文件仅保留 `File` / `Blob` 引用（禁止全量转 Base64 或 `ArrayBuffer`）
- 导入后，内存中仅维护 `Map<photoId, File | Blob>`（浏览器底层按磁盘句柄惰性读取，不占 JS 堆内存）。
- **严禁**调用 `FileReader.readAsDataURL()` 预加载原图，**严禁**同时把所有图片的 `Uint8Array` 留在堆中。

### 4.2 缩略图并发池（`thumbnailPool.ts`）
- 最大并发数冻结为 **`4`**（优先调度视口附近可见项，按需生成）。
- 解码方式：`createImageBitmap(blob, { imageOrientation: 'from-image' })`（兼容自动读取 EXIF 方向）。
- 缩放到长边不超过 **`360px`**，绘制到复用/临时 Canvas 后导出为小体积 `image/jpeg`（quality `0.75`，单张约 15–25 KB，300 张总内存 `< 8 MB`）。
- 立即调用 `bitmap.close()` 释放 GPU/原生纹理内存！
- 生成 `URL.createObjectURL(thumbBlob)` 缓存；点击 `New Batch` 或页面卸载时统一 `URL.revokeObjectURL()`。

### 4.3 高清预览（Lightbox / Marker 放大）按需瞬时加载
- 仅在用户放大查看单张图时为当前 1 张图创建临时 `ObjectURL`，关闭浮层或切换下一张时立即 `revokeObjectURL`。

### 4.4 导出管线（`zipExporter.ts` + `imageTransform.ts`）—— 顺序逐张 + STORE 无压缩
1. 导出器按 SKU 顺序、逐张遍历待导出的有效图片（并发严格为 **`1`**，保证峰值像素缓存仅占单张图）。
2. **快速直通（Fast Passthrough）**：
   - 当某张图的最终有效比例为 `original` **且** `rotation === 0` 时，直接 `await blob.arrayBuffer()` 转为 `Uint8Array` 写入 ZIP，**零 Canvas 解码、零重编码画质损失**。
3. **按需变换（Rotate / Pad）**：
   - 仅当 `rotation !== 0` 或需要 `1:1` / `3:4` 留白时，执行 `createImageBitmap(blob, { imageOrientation: 'from-image' })`。
   - 按 `04-EXPORT-CONTRACT-AND-RULES.md` 的数学公式计算目标画布 `(targetW, targetH)` 与绘制居中矩形，并确保 `targetW * targetH <= 16_000_000`（防止 Safari 16.7MP Canvas 静默失效）。
   - 用 `#FFFFFF` 铺满画布 → 应用旋转与居中绘制 → `canvas.toBlob(..., 'image/jpeg', 0.92)` → **立即 `bitmap.close()` 并置零画布 `canvas.width = 0; canvas.height = 0`**！
4. **ZIP 打包采用 `fflate` 流式 `Zip` + `ZipPassThrough`（level 0 STORE）**：
   - 使用 `fflate.Zip` 逐文件推入 `ZipPassThrough`（不压缩），把每次 `ondata` 吐出的 chunk 推入 `BlobPart[]` 列表，每个文件写完立即释放原临时 `Uint8Array` 引用；全部完成后用 `new Blob(chunks, { type: 'application/zip' })` 触发浏览器下载并定时释放 ObjectURL。
   - 文本 CSV 文件（`manifest.csv`、`photo_mapping.csv`）极小，同样使用 `ZipPassThrough`（或 `ZipDeflate`）写入根目录。
5. **可中断（AbortSignal）**：每处理完 1 张图检查一次 `signal.aborted`，用户点 `Cancel` 后 100ms 内中止并释放中间 chunk。

### 4.5 意外刷新本地持久化（`sessionDb.ts`）
- IndexedDB 库名 `packsku_db_v1`，包含两张表：
  - `sessions`：存储最新的 `BatchStateSnapshot`、`SessionMetrics`、`updatedAtMs`（体积 `< 200 KB`，每次状态防抖 400ms 自动落盘）。
  - `blobs`：以 `photoId` 为 key 存储原图 `Blob`（批量异步写入，单批失败如磁盘配额 `QuotaExceededError` 时自动降级：仅保留内存工作流并弹出黄色非阻断提示，**绝不抛未捕获异常阻塞用户**）。
- 点击 `New Batch` 时清空两张表，彻底释放磁盘空间。
