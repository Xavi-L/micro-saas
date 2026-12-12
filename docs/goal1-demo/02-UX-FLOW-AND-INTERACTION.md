# 02 — 交互流程、界面规范与快捷键冻结（UX Flow & Interaction Spec）

> **所属文档集**：PackSKU（目标 1 Demo）  
> **版本**：`v1.0-frozen`（2026-12-12）  
> **核心体验原则**：稳定、极简、零弹窗打扰、键盘优先（面向每天处理 100–300 张图的高频卖家/VA）

---

## 1. 整体布局与 4 步线性工作流

应用采用简洁的高信息密度桌面工作台布局（Light Mode 为主，高对比中性灰 + 清晰色块区分件组，避免花哨暗黑主题干扰服装颜色判断）：

```text
+------------------------------------------------------------------------------+
| [PackSKU]  [1. Import] -> [2. Split & Mark] -> [3. Review SKUs] -> [4. Export]|
|            Batch: 240 photos · 20 items · 20 markers   [Undo] [Redo] [?] [New]|
+------------------------------------------------------------------------------+
|                                                                              |
|                        Active Step Workspace Area                            |
|                                                                              |
+------------------------------------------------------------------------------+
| Status Bar: Active Mode · Keyboard Hints · Local-only Privacy Badge          |
+------------------------------------------------------------------------------+
```

### 顶栏（Global Top Bar）固定元素

1. **Brand & Privacy Badge**：`PackSKU` + 绿色本地图标 `100% Local · Photos Never Leave Your Device`。
2. **4-Step Stepper**：`1. Import` → `2. Split & Mark` → `3. Review SKUs` → `4. Export`。支持前后自由跳转回改（例如在 Step 3 发现少标了一张分隔图，跳回 Step 2 补充且**不丢失已填好的 SKU 与顺序**）。
3. **Live Batch Counters**：实时显示 `N photos · G items · M markers · D discarded`。
4. **Global Actions**：`Undo (⌘Z)`、`Redo (⇧⌘Z)`、`Shortcuts (?)`、`New Batch`（清空当前会话前弹出二次确认）。

---

## 2. 分步骤界面与交互冻结

### Step 1：Import & Sort（导入与排序）

**核心目标**：3 秒内把相机/Drive 的一整包照片按正确拍摄顺序导入，并可选导入 SKU 列表。

1. **核心上传区（Dropzone）**：
   - 大面积拖拽框，支持同时拖入多个文件或整个文件夹（支持 `webkitdirectory` 与 `DataTransferItem.webkitGetAsEntry()` 递归扫描一层及子目录）。
   - 提供两个显式按钮：`Select Photos`（多选文件）与 `Select Folder`（选文件夹）。
   - **内置演示入口**：次要按钮 `Load Sample Batch (20 SKUs · 240 Photos)`，点击即在本地生成 240 张带清晰标号/量尺线/手写风格 SKU 袋子卡的模拟图并直接进入 Step 2，顶部持久显示琥珀色徽章 `Sample Demo Data`。
2. **意外刷新恢复条（Session Recovery Banner）**：
   - 若 IndexedDB 中存在未完成的本地会话，在 Dropzone 上方展示：`Resume previous batch (240 photos, 20 items, saved 4m ago)`，提供 `Resume` 与 `Discard & Start Fresh`。
3. **导入校验摘要（Import Summary）**：
   - 展示已识别支持的 JPG/PNG 数量与总大小。
   - 若存在不支持格式（如 `.heic`, `.webp`, `.mov`, `.DS_Store`），以黄色非阻断提示条列出：`Skipped 3 unsupported files (2 .heic, 1 .DS_Store). Demo supports JPG & PNG.`，不中断流程。
   - 若文件总数 `> 300`，显示性能提示条（不硬阻断，但提示推荐单批 ≤ 300 张以获得最佳性能）。
4. **排序策略选择（Sort Order）**：
   - 单选切换：
     - `Capture Time (EXIF)`：优先读取 EXIF `DateTimeOriginal` 升序；对缺失 EXIF 的文件自动降级按自然文件名补齐。若批次中超过 20% 照片缺失 EXIF 时间戳（如 Google Drive 导出），系统自动将默认高亮切换为 `Filename (Natural A→Z)` 并给出提示 `EXIF timestamps incomplete — defaulted to natural filename order`。
     - `Filename (Natural A→Z)`：使用自然序（`IMG_2.jpg` 排在 `IMG_10.jpg` 之前）。
   - 排序切换规则：若用户已在 Step 2 做过手动分件或调序，切换排序前弹出确认提示（会重置手动分界）。
5. **可选 SKU 列表面板（Optional SKU List，折叠/右侧卡片）**：
   - **Tab A — Paste / Upload List**：多行文本框粘贴 SKU（每行一个）或上传 `.txt` / `.csv`（自动取第一列，若首行大小写不敏感等于 `sku` 则自动跳过表头），实时显示 `Loaded 20 SKUs`。
   - **Tab B — Auto Pattern**：前缀（如 `SKU-`）、起始号（如 `101`）、位数（如 `3`）→ 实时预览 `SKU-101, SKU-102, SKU-103...`。
   - 导入的 SKU 列表将在进入 Step 3 时按顺序自动预填到对应件组（也可随时在 Step 3 点击 `Apply SKU List` 重新映射）。
6. **主操作按钮**：`Continue to Split & Mark →`（导入 ≥ 1 张有效图片后启用）。

---

### Step 2：Split & Mark（快捷分件与标记分隔图）

**核心目标**：让卖家/VA 在 1–2 分钟内，通过单手键盘 + 缩略图网格把 240 张照片精准切分为 20 件衣服，并标记好邮寄袋分隔图。

1. **顶部工具条（Split Toolbar）**：
   - **Split Mode 切换（Segmented Control）**：
     - `Marker Ends Item`（**默认**，图标提示 `[Photos...] [Marker] |` — 完美契合英国卖家“每件最后一张拍手写 SKU 邮寄袋”的流程）
     - `Marker Starts Item`（图标提示 `| [Marker] [Photos...]` — 契合“先拍 SKU 卡再拍衣服”的流程）
   - **缩略图密度滑块（Grid Size）**：`S / M / L`（默认 `M`，每行约 6–8 张，兼顾一眼扫全貌与能看清袋子/标签特征）。
   - **快捷操作按钮**（与键盘快捷键 100% 一一对应，方便鼠标党）：
     - `Mark as Separator (M / Space)`
     - `Split Before Here (B)`
     - `Discard Photo (X)`
     - `Rotate +90° (R)`
     - `Zoom (Z)`
   - **主操作按钮**：`Review N Items →`。
2. **虚拟滚动缩略图网格（Virtualized Thumbnail Grid）**：
   - 每张缩略图卡片视觉状态冻结如下：
     - **普通商品图（Active Item Photo）**：顶部彩色细条标识所属件组（8 色循环柔和色带，确保相邻两件颜色明显区分），左上角显示组内序号（`#1 · Cover` 对组内首张加星标，`#2`, `#3`...），右下角显示文件名简写。
     - **分隔/标记图（Marker Photo）**：醒目琥珀色边框 + 半透明标签 `MARKER · EXCLUDED` + 剪刀/分界视觉指示线（在 `Marker Ends Item` 模式下右侧显示粗分界竖条，在 `Marker Starts Item` 模式下左侧显示粗分界竖条）。**缩略图画面保持清晰可读，不被遮挡死**。
     - **无标记分界线（Manual Break）**：在目标图片左侧渲染明显的蓝色粗分界竖条与 `NEW ITEM` 微标，不排除任何图片。
     - **丢弃图（Discarded Photo）**：50% 灰化 + 红棕色角标 `EXCLUDED`，不参与分组切割，不计入主图。
     - **当前键盘焦点（Focused Card）**：高对比度 3px 蓝框聚焦环，随方向键自动 `scrollIntoView({ block: 'nearest' })`。
   - **组边界提示**：当某次标记导致出现“0 张有效商品图的空件组”（如连续两张都标成了 Marker）或“末尾遗留未封口组”（在 `Marker Ends Item` 模式下最后几张之后没有 Marker），在顶部计数区给出温和提示（`1 trailing group without marker — verify in Review`），绝不静默丢弃图片！
3. **快速放大浮层（Quick Zoom Lightbox）**：
   - 按 `Z` / `Enter` 或双击缩略图，瞬时加载高清图全屏预览；支持左右键切换相邻图、直接在预览中按 `M` / `B` / `X` / `R` 标记、`Esc` 关闭。

---

### Step 3：One-Screen Review & Polish（一屏 SKU 核对与微调工作台）

**核心目标**：一屏完成每一件衣服的 **SKU 录入、主图确认、照片排序、旋转校正、留白比例确认**，彻底消除串件和误删。

#### 界面三栏结构（固定高度，互不遮挡）

```text
+-------------------+--------------------------------------+------------------------+
| Left: Item List   | Center: Selected Item Photo Strip    | Right: Marker & Export |
| (240px)           | (Flex-1)                             | Inspector (320px)      |
|                   |                                      |                        |
| [Apply SKU List]  | SKU: [ UK-104          ] [Valid ✓]   | [Pinned Marker Photo]  |
| [Batch Aspect v]  |  ↑ Enter jumps to next item's SKU    |  (Click to zoom 2x,    |
|                   |                                      |   read handwritten SKU |
| > #01 UK-101 (11) | Cover Preview (with 3:4 pad frame)   |   directly here!)      |
|   #02 UK-102 (10) |                                      |                        |
| ! #03 [Empty] (9) | Draggable Ordered Photo Grid:        | Item Aspect Padding:   |
| ! #04 UK-101 DUP  | [01★ Cover] [02] [03] [04] [05]...   | ( ) Original           |
|   #05 UK-105 (12) |  Hover/Select actions:               | ( ) 1:1 Square         |
|                   |  ★Cover  ↻Rotate  ✕Discard  ←Move→   | (●) 3:4 Portrait       |
|                   |                                      |                        |
|                   | Group Fixes:                         | Apply To:              |
|                   | [Move 1st to Prev] [Move Last to Next| (●) All Item Photos    |
|                   | [Merge with Prev]  [Split Selected]  | ( ) Cover Photo Only   |
+-------------------+--------------------------------------+------------------------+
```

#### 关键交互细节冻结

1. **极速 SKU 录入流（核心效率亮点）**：
   - 右栏默认固定展示当前件组关联的 **Marker Photo**（若存在），支持点击放大 / 滚轮缩放，以及快捷旋转（防止手写 SKU 袋子拍倒了看不清！）。
   - 中栏顶部 SKU 输入框支持按 `Enter` 自动确认并**直接跳焦到下一件的 SKU 输入框**；用户在看右侧袋子照的同时连续敲击 `UK-101` `Enter` `UK-102` `Enter`... 20 件 SKU 可在 30 秒内录完。
   - 输入框下方实时展示清洗后的文件夹名预览（仅当原始 SKU 包含空格或非法字符时显示：`Folder name: UK-104_A`），并实时标红提示 **空 SKU** 或 **重复 SKU（大小写不敏感）**。
   - 左栏顶部的 `Apply SKU List / Auto-Number` 弹窗允许随时一键按列表或规则批量填充（支持选择 `Fill empty SKUs only` 或 `Overwrite all SKUs`）。
2. **主图确认与组内排序**：
   - 每张图显示明确导出编号：`01 (Cover)`、`02`、`03`...
   - 点击任意照片的星标按钮或选中后按 `C`，该图立即成为主图并移动到 `01` 位（其余照片保持相对顺序后移）。
   - 支持鼠标拖拽排序（`@dnd-kit`）及键盘 `[` / `]` 左右微调顺序。
3. **边缘串件快速纠错（Group Boundary Fixes）**：
   - 无需退回 Step 2 也能修复个别分错件的边界照片：
     - 选中组内第一张图时，一键 `Move to Previous Item`；
     - 选中组内最后一张图时，一键 `Move to Next Item`；
     - 整组操作：`Merge with Previous Item`（两件错拆成两半时合并）；`Split New Item Here`（在当前选中图前拆出新件组）。
   - 所有操作均进入全局 Undo/Redo 栈。
4. **旋转与防裁切留白实时预览**：
   - 单张旋转：`R`（+90° CW）、`Shift+R`（-90° CCW）；整件批转：`Rotate All +90°`。
   - 全批次默认比例可在左栏顶部一键统一设置（如全部设为 `3:4 Portrait` 或 `1:1 Square` 或 `Original`），同时允许在右栏为个别件覆盖设置。
   - 中栏主图/选中图预览框按所选比例实时渲染纯白 `#FFFFFF` 留白画框，直观展示**量尺边缘完整保留、零裁切**的效果。
5. **左侧件组导航与校验徽章**：
   - 每件显示序号、SKU、有效图数、异常图标：
     - 绿色勾：SKU 合法且非重、有效图 ≥ 1、主图已定。
     - 红色感叹号：空 SKU / 重复 SKU / 有效图为 0。
   - 底部提供过滤开关 `Show Issues Only (N)`，方便在 50 件里一键定位待修项。

---

### Step 4：Verify & Export（零缺陷审计与打包导出）

**核心目标**：在生成 ZIP 前用显式数字证明“无串件、无漏图、无标记图混入”，一键完成打包并输出客观计时摘要。

1. **Pre-Export Integrity Audit Card（导出前审计卡片）**：
   - **数量守恒看板**：
     - `Total Imported Supported Photos: 240`
     - `= Exported Item Photos (220) + Excluded Marker Photos (20) + Discarded Photos (0)`
     - 守恒通过显示绿色校验条 `100% Accounted For · 0 Unassigned · 0 Markers in Export`。
   - **阻断项清单（Blocking Issues — 若 > 0 则禁用 Export 按钮）**：
     - 空 SKU 件组（点击直接跳回 Step 3 对应件组并聚焦 SKU 输入框）
     - 重复 SKU 件组（大小写或清洗后目录名冲突）
     - 0 张有效图的空件组（提供一键 `Delete Empty Group` 或跳回检查）
   - **非阻断提醒（Warnings — 允许继续导出）**：
     - 仅有 1 张图的件组提醒（防止误切）
     - 未使用 Marker 封口的件组提醒
2. **Export Options Panel（导出参数确认）**：
   - Batch Export Aspect Mode 汇总确认（`Original` / `1:1` / `3:4` 及应用范围 `All Photos` / `Cover Only`）。
   - Output Resolution Cap（仅在需要重编码/留白时生效）：
     - `Listing Optimized (Max 2048px)`（**默认**，清晰度超越 eBay 1600px 放大标准，体积适中且 100% 避开 Safari Canvas 内存上限）
     - `High Resolution (Max 3000px)`
   - Output Structure 预览树：
     ```text
     packsku_20261212_2035/
       ├── manifest.csv
       ├── photo_mapping.csv
       ├── UK-101/
       │   ├── UK-101_01.jpg  (Cover)
       │   └── UK-101_02.jpg ...
       └── ... (20 SKU folders)
     ```
3. **导出执行与进度条**：
   - 主按钮：`Export ZIP Pack (20 SKUs · 220 Photos)`。
   - 导出过程中展示实时进度条：`Processing UK-104 (83 / 220 photos)...` + `Cancel` 按钮（可安全中断并释放内存）。
4. **导出完成卡片（Completion & Timing Summary）**：
   - 显示导出成功文件大小与文件数。
   - **Workflow Benchmark Summary**（供用户验证与 48 小时试点客观记录）：
     - `Items: 20 · Exported Photos: 220 · Markers Excluded: 20 · Discarded: 0`
     - `Active Session Time: 03m 42s (11.1s / item)`
     - 若为演示样本，强制附加醒目说明：`Sample Demo Data — not a real user benchmark`。
     - 按钮：`Copy Summary`、`Download manifest.csv Separately`、`Back to Review`、`Start New Batch`。

---

## 3. 快捷键总表冻结（Keyboard Shortcuts Contract）

> **输入保护原则**：当焦点位于 `<input>` / `<textarea>` / `<select>` 内时，单字母快捷键（`M`/`B`/`X`/`R`/`C`/`J`/`K` 等）**必须自动禁用**，防止打 SKU 字母时误触；仅允许 `Enter`（SKU 框跳下一件）、`Esc`（失焦）以及 `Alt+ArrowUp/Down` 生效。

| 作用域 | 快捷键 | 行为 |
|---|---|---|
| 全局 | `Cmd/Ctrl + Z` | 撤销（Undo） |
| 全局 | `Cmd/Ctrl + Shift + Z` 或 `Cmd/Ctrl + Y` | 重做（Redo） |
| 全局 | `?` | 打开/关闭快捷键速查浮层 |
| 全局 | `Esc` | 关闭当前预览浮层 / 弹窗，或使输入框失焦 |
| Step 2（网格分件） | `ArrowLeft` / `Right` / `Up` / `Down` | 在缩略图网格中移动焦点 |
| Step 2（网格分件） | `M` 或 `Space` | 切换当前图是否为 **Marker 分隔图**（自动排除并切分） |
| Step 2（网格分件） | `B` | 切换当前图之前是否插入 **Manual Break（不排图分界）** |
| Step 2（网格分件） | `X` | 切换当前图是否为 **Discarded 丢弃图** |
| Step 2（网格分件） | `R` / `Shift + R` | 当前图顺时针 +90° / 逆时针 -90° 旋转 |
| Step 2（网格分件） | `Z` 或 `Enter` | 放大预览当前图 |
| Step 3（一屏核对） | `J` / `Alt + ArrowDown` | 切换到下一件商品 |
| Step 3（一屏核对） | `K` / `Alt + ArrowUp` | 切换到上一件商品 |
| Step 3（SKU 输入框内） | `Enter` | 确认当前 SKU 并自动跳焦到下一件的 SKU 输入框 |
| Step 3（SKU 输入框内） | `Shift + Enter` | 跳焦到上一件的 SKU 输入框 |
| Step 3（照片区） | `ArrowLeft` / `ArrowRight` | 切换当前件内的选中照片 |
| Step 3（照片区） | `C` | 将当前选中照片设为 **主图（Cover `#1`）** |
| Step 3（照片区） | `[` / `]` | 将当前选中照片左移 / 右移一位 |
| Step 3（照片区） | `R` / `Shift + R` | 当前选中照片 +90° / -90° 旋转 |
| Step 3（照片区） | `X` | 切换当前选中照片的丢弃状态 |
| Step 3（照片区） | `1` / `2` / `3` | 当前件留白设为 `Original` / `1:1` / `3:4` |
| Step 3（照片区） | `Z` | 放大当前选中照片 |
| Step 3（照片区） | `V` | 放大当前件关联的 Marker 参考图 |

---

## 4. 异常态与边界交互冻结

| 异常场景 | 冻结处理方式 |
|---|---|
| 拖入文件夹混有 `.heic` / `.DS_Store` / 视频 / 0 字节损坏文件 | 导入时过滤，不计入有效图库，顶部明确展示跳过文件列表与原因；若解码缩略图失败则标记为损坏图并允许一键剔除。 |
| 手机/相机窄屏访问（视口宽度 `< 768px`） | 允许查看，但顶部展示温和提示：`Best experienced on desktop/laptop for keyboard batch sorting (100–300 photos).` |
| SKU 包含非法字符（如 `A/B: 101*`）或 Windows 保留字（`CON`, `AUX`） | 保留用户输入到 `manifest.csv` 的 `sku` 列，自动派生安全目录名 `sku_safe` 并实时预览；若两个不同原始 SKU 清洗后碰撞为同一个 `sku_safe`（如 `A/1` 与 `A-1`），视为冲突并阻断导出。 |
| 某件衣服仅 1 张图被全部标为 Discarded，导致该件 0 张有效图 | 左侧导航红标提示，导出前阻断，提供一键 `Restore Photos` 或 `Remove Empty Group`。 |
| 浏览器意外关闭/刷新 | IndexedDB 已保存元数据与文件句柄/Blob 缓存，刷新后于 Step 1 顶部提供一键恢复；若存储配额不足导致部分原图无法缓存，顶部温和提示 `Session metadata saved; keep tab open until export completes`（不崩溃）。 |
