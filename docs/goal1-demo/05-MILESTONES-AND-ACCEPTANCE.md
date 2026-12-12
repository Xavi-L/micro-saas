# 05 — 开发里程碑、测试矩阵与验收清单冻结（Milestones & Acceptance）

> **所属文档集**：PackSKU（目标 1 Demo）  
> **版本**：`v1.0-frozen`（2026-12-12）  
> **总工期预算**：4–6 天（按单人每天 6–8 小时估算；M1–M5 覆盖 5 天核心开发与测试，预留第 6 天用于真实样本试跑与细节打磨）

---

## 1. 分阶段开发里程碑（M1–M5）

每个里程碑均为可独立编译、可独立测试、可独立验收的原子增量。

### M1（Day 1）：工程脚手架 + 纯领域核心引擎（`src/core/`）+ 单元测试

**交付范围**：
- 在 `/Users/xavier/micro-saas` 初始化 Vite 6 + React 19 + TypeScript（strict）+ Tailwind CSS v4 + `vite-plugin-pwa` + Vitest 工程；配置 `package.json` 脚本：`dev`、`build`、`typecheck`（`tsc --noEmit`）、`test`（`vitest run`）、`test:e2e`（`playwright test`）。
- 完整实现零 DOM 依赖的 `src/core/` 全部模块：
  - `config.ts`、`types.ts`
  - `sorting.ts`（格式白名单过滤、EXIF 优先 + 自然文件名排序、自动默认策略判定）
  - `grouping.ts`（`marker-ends-item` & `marker-starts-item` 分件状态机、`toggleMarker`、`toggleManualBreak`、`toggleDiscard`、`setCoverPhoto`、`reorderGroupPhotos`、`moveBoundaryPhotoToPrev/Next`、`mergeWithPreviousGroup`、`splitGroupBeforePhoto`、`removeEmptyGroup`、`switchSplitMode`、`flattenGroupsForGrid`）
  - `sku.ts`（SKU 列表/CSV 解析、自动编号生成、`sanitizeSkuForPath`、原始与安全名双碰撞检测）
  - `aspectMath.ts`（旋转后尺寸、`original` / `1:1` / `3:4` 零裁切包围计算、`maxEdge` 与 Safari 16MP 上限钳位、直通判定）
  - `integrity.ts`（守恒不变量与 7 类阻断项 + 3 类警告项审计）
  - `csv.ts`（RFC 4180 安全编码、`manifest.csv` 与 `photo_mapping.csv` 生成器）
- 编写 `tests/unit/` 覆盖上述所有核心算法与边界条件。

**准出标准**：
- `npm run typecheck` 通过（0 error）
- `npm run test` 全部绿灯（核心规则 100% 覆盖）
- `npm run build` 成功生成静态 `dist/`

---

### M2（Day 2）：本地导入、内存安全缩略图池、状态库与 Step 1 / Step 2 工作台

**交付范围**：
- 实现 `src/services/fileIngest.ts`（文件/文件夹递归扫描、`exifr` 头部读取、跳过非支持格式汇总）。
- 实现 `src/services/thumbnailPool.ts`（并发上限 4、`createImageBitmap` + EXIF 方向校正 + 360px 缩略图、ObjectURL 清理）。
- 实现 `src/services/sessionDb.ts`（IndexedDB 元数据防抖保存、Blob 异步缓存与 `QuotaExceededError` 优雅降级）。
- 实现 `src/store/useBatchStore.ts`（Zustand + Immer + 50 步 Undo/Redo 栈 + 会话计时器）。
- 实现公共布局壳（`TopBar`、`Stepper`、`StatusBar`、`ShortcutModal`）与 **Step 1（Import & Sort）**、**Step 2（Split & Mark）**：
  - `@tanstack/react-virtual` 虚拟滚动网格
  - 全套 Step 2 键盘快捷键（`Arrows` / `M` / `Space` / `B` / `X` / `R` / `Shift+R` / `Z` / `Enter` / `Undo` / `Redo`）
  - 高清 Quick Zoom Lightbox（关闭立即 `revokeObjectURL`）
  - `Marker Ends Item` 与 `Marker Starts Item` 模式切换

**准出标准**：
- 可拖入 200+ 本地 JPG/PNG 文件夹，3 秒内出首批缩略图，滚动流畅无卡顿
- 刷新页面后可弹出 `Resume previous batch` 并完整恢复分组状态
- `npm run typecheck && npm run test && npm run build` 全部通过

---

### M3（Day 3）：Step 3 一屏 SKU 核对与微调工作台

**交付范围**：
- 实现 Step 3 三栏工作台：
  - 左栏：Item 导航列表、校验状态徽章（绿勾/红感叹号）、`Show Issues Only` 过滤器、`Apply SKU List / Auto-Number` 批填弹窗、全批次默认留白快捷切换。
  - 中栏：SKU 输入框（`Enter` 确认并自动跳焦下一件、`Shift+Enter` 跳上一件、实时清洗目录名预览与冲突标红）、主图实时比例留白预览画框、基于 `@dnd-kit` 的组内照片拖拽排序网格、主图星标（`C`）、单张/整件旋转（`R`）、丢弃切换（`X`）、边缘纠错按钮（`Move 1st to Prev` / `Move Last to Next` / `Merge with Prev` / `Split Here`）。
  - 右栏：固定展示当前件关联的 **Marker Photo 参考图**（支持点击 2x 放大与独立临时旋转查看倒置手写 SKU）、单件比例覆盖设置（`Original` / `1:1` / `3:4` + `All Photos` / `Cover Only`）。
- 严格执行“输入框聚焦时禁用单字母快捷键”保护逻辑，并补齐组件/状态交互测试。

**准出标准**：
- 20 件 SKU 可仅凭键盘看右侧 Marker 图在 1 分钟内连续录完且不误触发快捷键
- 主图切换、拖拽排序、跨组移图、撤销/重做全程满足 `integrity.ts` 守恒不变量
- `npm run typecheck && npm run test && npm run build` 全部通过

---

### M4（Day 4）：Step 4 审计、流式 ZIP/CSV 导出管线与内置 240 图样本生成器

**交付范围**：
- 实现 `src/services/imageTransform.ts`（单张按需高清旋转 + 1:1/3:4 白底零裁切留白、`bitmap.close()` + Canvas 归零释放、直通零重编码路径）。
- 实现 `src/services/zipExporter.ts`（顺序逐张处理 + `fflate` `ZipPassThrough` STORE 模式打包 + `manifest.csv` & `photo_mapping.csv` 写入 + 精确进度回调 + `AbortSignal` 取消支持）。
- 实现 `src/services/sampleGenerator.ts`（一键本地合成 **20 个 SKU / 240 张模拟图**：每件 11 张服装模拟图含正面/背面/水洗标/带刻度量尺横图/偶发倒置图 + 第 12 张清晰可读的手写风格 `UK-101`..`UK-120` 邮寄袋标记卡），并在全局与导出摘要强制显示 `Sample Demo Data` 标识。
- 实现 Step 4 完整界面：Pre-Export Integrity Audit 卡片（阻断项可一键跳回 Step 3 定位修复）、Export Options、实时进度条与取消、导出完成页（含耗时摘要与复制按钮、单独下载 CSV 按钮）。

**准出标准**：
- 导出真实 ZIP 可在 macOS/Windows 原生解压，文件夹名与文件编号 100% 符合 `04-EXPORT-CONTRACT-AND-RULES.md`
- 补齐 ZIP 打包与 CSV 对账集成测试（测试内用 `fflate.unzipSync` 自动解包断言）
- `npm run typecheck && npm run test && npm run build` 全部通过

---

### M5（Day 5，含 Day 6 缓冲）：PWA 离线化、300 图压测、Playwright E2E 验收与录屏就绪

**交付范围**：
- 完善 PWA Manifest、图标（192/512）与离线 Service Worker 预缓存，验证断网状态下打开页面仍可完整导入、分件、导出。
- 编写并跑通 Playwright E2E 测试套件（`tests/e2e/`）：
  1. 完整 20-SKU / 240-Photo 闭环测试（含解包断言零漏图/零串件/零标记图混入/精确 3:4 输出尺寸）；
  2. 阻断校验测试（空 SKU、重复 SKU 大小写碰撞、目录名清洗碰撞阻断并一键跳回修复）；
  3. 刷新恢复测试（IndexedDB 恢复后数据一致）。
- 执行 **300 张高分辨率 JPEG（每张 ≥ 3 MB，总计 ≥ 1 GB）**本地内存压测脚本（`scripts/generate-fixture.mjs` 生成真实大图测试集），实测 `Original` 与 `3:4` 两种模式完整导出无崩溃。
- 打磨空状态文案、新手引导提示与 15 秒演示录屏流程（确认无任何中文泄露、无未标注的模拟数据宣称）。

**准出标准**：
- `npm run typecheck`、`npm run test`、`npm run build`、`npm run test:e2e` 全部绿灯
- 通过下方第 3 节全部人工与性能验收条款

---

## 2. 自动化测试矩阵冻结

| 测试类别 | 测试文件 | 必测核心场景 |
|---|---|---|
| 排序与过滤 | `tests/unit/sorting.test.ts` | `.jpg/.jpeg/.png` 接纳；`.heic/.DS_Store/0B` 跳过；自然序 `IMG_2 < IMG_10`；EXIF 优先与 >20% 缺失自动切自然序；同秒连拍按自然文件名破平 |
| 分件状态机 | `tests/unit/grouping.test.ts` | `marker-ends-item` 与 `marker-starts-item` 双向对称；连续标记两次严格可逆；乱序标分隔图结果与顺序标完全一致；首图/尾图设为标记不生成非法脏态；`manual-break` 切分与撤消；`setCoverPhoto` 必置 `01` 位；跨组移图不丢/不串 Marker；`mergeWithPreviousGroup` 双 Marker 守恒；`switchSplitMode` 锚点保留 SKU |
| SKU 规则 | `tests/unit/sku.test.ts` | 多行粘贴与 CSV 第一列提取；跳过 `SKU` 表头；特殊字符替换；首尾点号清理；Windows 保留名 `CON`/`AUX`/`NUL` 加 `_SKU`；大小写不敏感重复检测与清洗后碰撞检测（`A/1` vs `A-1`） |
| 留白数学 | `tests/unit/aspectMath.test.ts` | 0/90/180/270 旋转后宽高交换；`1:1` 与 `3:4` 宽图上下补白、窄图左右补白且严格 `drawW <= canvasW && drawH <= canvasH`（0 裁切）；超大图按 `maxEdge=2048` 钳位；极端长宽比满足 `canvasW * canvasH <= 16_000_000`；`cover-only` 范围判定与直通判定 |
| 守恒与审计 | `tests/unit/integrity.test.ts` | 7 类 `BlockingIssue` 全部精确触发与解除；3 类 `WarningIssue` 不阻断导出；任意合法分件结果满足导入数 = 导出 + 标记 + 丢弃 |
| CSV 生成 | `tests/unit/csv.test.ts` | `manifest.csv` 与 `photo_mapping.csv` 列名、顺序、引号/逗号转义、多图 ` \| ` 分隔完全符合冻结契约 |
| E2E 闭环 | `tests/e2e/full-workflow.spec.ts` | 加载 20-SKU/240-Photo 样本 → 键盘标记 20 张 Marker → 录 20 个 SKU → 设主图/旋转/选 `3:4` → 验证审计通过 → 下载 ZIP 并解包断言：20 文件夹、220 张图、0 张 Marker 混入、`manifest.csv` 20 行、`photo_mapping.csv` 220 行、导出图比例为精确 `3:4` |
| 冲突阻断 E2E | `tests/e2e/validation-and-recovery.spec.ts` | 故意制造空 SKU 与大小写重复 SKU 验证 Export 按钮禁用并跳转修复；刷新页面验证 IndexedDB 恢复提示与状态还原 |

---

## 3. Demo 最终验收清单（Exit Gate）

Demo 开发完成后，必须逐项勾选全部条款方可视为**目标 1 Demo 交付完成**：

### A. 功能与数据完整性（对应调研第 45 行）
- [ ] 使用 **20 件真实二手服装照片**（约 100–300 张）完整跑通 4 步流程，导出 ZIP 解压核验：
  - [ ] **无串件**：每件 SKU 文件夹内所有照片均属于该件衣服；
  - [ ] **无漏图**：导入有效照片数严格等于导出商品图 + 排除标记图 + 丢弃图；
  - [ ] **无标记图混入**：所有手写 SKU 邮寄袋/标记图 100% 未进入任何 SKU 输出目录；
  - [ ] **主图与顺序正确**：每件 `*_01.jpg` 均与用户确认的主图一致，后续编号顺序一致；
  - [ ] **防裁切留白有效**：含尺子/量尺的照片在 `3:4` 与 `1:1` 模式下完整可见、四周纯白留白、无边缘裁切。
- [ ] `manifest.csv` 与 `photo_mapping.csv` 可直接用 Excel / Google Sheets 打开无乱码、无错列。

### B. 性能、离线与体验
- [ ] **300 张高分辨率 JPEG（总计 ≥ 1 GB）**在 Chrome 与 Safari 桌面端均能完成导入、网格滑动、分件与 `3:4` 留白导出，**无页面崩溃、无黑屏/白屏导出图**。
- [ ] 断网（Offline）后刷新页面（PWA 已安装/缓存）仍可完成完整本地流程；Network 面板确认零图片数据外发。
- [ ] 全应用英文文案自然地道，无中文残留、无控制台报错。

### C. 商业验证与演示就绪（对应调研第 57、281–289 行）
- [ ] 完成页准确输出真实会话耗时摘要，可用于后续与真实卖家原流程进行客观计时对比。
- [ ] 一键演示样本可顺畅录制 **15 秒核心对比画面**（240 张散乱图 → 快捷分件 → 20 个规范 SKU 文件夹 + 主图在前 + 量尺完整），且画面显式标明为 `Sample Demo Data`。
- [ ] **重要商业纪律提醒**：Demo 完成后，下一步立即按调研报告的“48 小时三个动作”招募真实卖家/VA 获取授权真实样本、计时对比并验证小额付费意愿（如 `$5/批` 或 `$15` 早期版），在未拿到行为承诺前**不提前扩写 OCR、云同步或支付后端**。
