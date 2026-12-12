# 04 — 分件算法、留白计算与导出契约冻结（Export Contract & Core Rules）

> **所属文档集**：PackSKU（目标 1 Demo）  
> **版本**：`v1.0-frozen`（2026-12-12）  
> **约束**：本文档中每一条公式、状态迁移规则、CSV 列名与守恒不变量均须对应编写 Vitest 单元测试，严禁实现层私自偏离。

---

## 1. 导入过滤与排序规则（`src/core/sorting.ts`）

### 1.1 支持文件判定
- 仅接受同时满足以下条件的文件：
  - 扩展名（小写）属于 `.jpg`、`.jpeg`、`.png`；
  - 忽略隐藏系统文件（文件名以 `.` 开头如 `.DS_Store`、`._IMG_001.jpg`，以及 `Thumbs.db`）；
  - `file.size > 0`。
- 若 `file.type` 为空（部分旧浏览器/文件夹拖拽场景），根据扩展名安全回填 `image/jpeg` 或 `image/png`。

### 1.2 自然序比较器与 EXIF 排序规则
- **自然文件名排序（`name-natural-asc`）**：
  - 使用 `new Intl.Collator('en', { numeric: true, sensitivity: 'base' })` 比较 `relativePath`（优先）或 `originalName`。
  - 保证 `IMG_2.jpg < IMG_10.jpg < IMG_100.jpg`。
- **拍摄时间排序（`exif-asc`）**：
  - 比较两张图的 `exifCapturedAtMs`：
    1. 两者均非 `null` 且不等：按 `a.exifCapturedAtMs - b.exifCapturedAtMs` 升序；
    2. 仅一方有 `exifCapturedAtMs`：两者退化为比较各自可用时间戳 `exifCapturedAtMs ?? lastModifiedMs`，若仍相等则按自然文件名序破平；
    3. 两者时间相等（连拍同一秒内）：按自然文件名序破平（确保稳定可复现）。
- **导入默认排序自动选择**：
  - 统计有效照片中 `exifCapturedAtMs !== null` 的比例：
    - 若 `>= 80%` 含 EXIF 拍摄时间，默认选中 `exif-asc`；
    - 否则自动默认选中 `name-natural-asc` 并在 UI 显示原因说明。

---

## 2. 规范分件状态机（`src/core/grouping.ts`）

所有分组操作均作用在规范状态 `(photosById, groups, splitMode)` 上的**纯函数**，每一步操作后必须满足以下**全局不变量（Invariant）**：
1. 任意 `photoId ∈ Object.keys(photosById)` 在全部 `groups` 的 `photoIds ∪ {markerPhotoId}` 中**出现且仅出现一次**。
2. 任意 `group.markerPhotoId !== null` 时，`photosById[markerPhotoId].role === 'marker'`；任意 `id ∈ group.photoIds` 时，`photosById[id].role !== 'marker'`。
3. 任意 `group`：若其 `activePhotoIds = group.photoIds.filter(id => photosById[id].role === 'active')` 非空，则 `group.coverPhotoId` 必属于 `activePhotoIds`（若原先为空或被移除/丢弃，自动回退为 `activePhotoIds[0]`）；若 `activePhotoIds` 为空，则 `group.coverPhotoId = null`。

### 2.1 Step 2 网格展平顺序（`flattenGroupsForGrid`）
用于 Step 2 虚拟网格渲染，确保每张图视觉位置稳定：
- 遍历 `groups`（索引 `g = 0 .. groups.length - 1`）：
  - 若 `splitMode === 'marker-starts-item'`：先输出 `group.markerPhotoId`（若非空），再依次输出 `group.photoIds`；
  - 若 `splitMode === 'marker-ends-item'`：先依次输出 `group.photoIds`，再输出 `group.markerPhotoId`（若非空）。

### 2.2 `toggleMarker(state, photoId)` 精确规则

#### 模式 A：`splitMode === 'marker-ends-item'`（默认 — 邮寄袋在每件末尾）
1. **设为 Marker（当前 `role !== 'marker'`）**：
   - 找到 `photoId` 所在组 `groups[g]` 及其在 `photoIds` 中的下标 `k`。
   - 切分 `before = photoIds.slice(0, k)`，`after = photoIds.slice(k + 1)`；保留原组 `oldMarker = groups[g].markerPhotoId`。
   - 将 `photosById[photoId].role = 'marker'`。
   - 若 `after.length === 0 && oldMarker === null`（即标记的是该组末尾最后一张，且后面无旧 marker）：
     - 直接就地封口：`groups[g]` 更新为 `{ ...groups[g], photoIds: before, markerPhotoId: photoId }`（**不产生多余空尾组**）。
   - 否则拆分为两组：
     - 左组（继承原 `id` 与 `sku`）：`{ ...groups[g], photoIds: before, markerPhotoId: photoId }`；
     - 右组（新建 `id`，空 `sku`）：`{ id: newId(), sku: '', photoIds: after, markerPhotoId: oldMarker, coverPhotoId: firstActive(after), aspectOverride: null, aspectScopeOverride: null }`。
2. **取消 Marker（当前 `role === 'marker'`）**：
   - 找到 `markerPhotoId === photoId` 的组 `groups[g]`。
   - 将 `photosById[photoId].role = 'active'`。
   - 若存在下一组 `groups[g + 1]`：将下一组合并回 `groups[g]`：
     - `groups[g].photoIds = [...groups[g].photoIds, photoId, ...groups[g + 1].photoIds]`；
     - `groups[g].markerPhotoId = groups[g + 1].markerPhotoId`；
     - 删除 `groups[g + 1]`。
   - 否则（已是最后一组）：仅将 `photoId` 追加至 `groups[g].photoIds` 末尾，并置 `groups[g].markerPhotoId = null`。

#### 模式 B：`splitMode === 'marker-starts-item'`（标记图在每件开头）
与模式 A 完全对称：
1. **设为 Marker**：
   - 切分 `before = photoIds.slice(0, k)`，`after = photoIds.slice(k + 1)`，原组 `oldMarker = groups[g].markerPhotoId`。
   - 将 `photosById[photoId].role = 'marker'`。
   - 若 `before.length === 0 && oldMarker === null`：直接就地成为本组开端标记 `{ ...groups[g], markerPhotoId: photoId, photoIds: after }`（**不产生多余空首组**）。
   - 否则拆分为左组 `{ ...groups[g], photoIds: before, markerPhotoId: oldMarker }` 与右组 `{ id: newId(), sku: '', photoIds: after, markerPhotoId: photoId, ... }`。
2. **取消 Marker**：
   - 将 `photosById[photoId].role = 'active'`。
   - 若存在上一组 `groups[g - 1]`：合并入上一组 `groups[g - 1].photoIds = [...groups[g - 1].photoIds, photoId, ...groups[g].photoIds]` 并删除 `groups[g]`。
   - 否则（已是第 0 组）：将 `photoId` 插入 `groups[0].photoIds` 头部，并置 `groups[0].markerPhotoId = null`。

> **可验证性质**：在两种模式下，对任意照片连续执行两次 `toggleMarker` 均严格还原分组结构（除新旧空组 SKU 外完全无损）；按任意顺序标记多张分隔图，最终分组结果完全一致。

### 2.3 `toggleManualBreak(state, photoId)` 精确规则
- 若 `photoId` 位于 `groups[g].photoIds` 的下标 `k > 0`：
  - 在 `k` 之前切分，不排除任何照片：
    - `marker-ends-item` 模式：左组 `photoIds[0..k-1], marker: null`，右组 `photoIds[k..end], marker: oldMarker`；
    - `marker-starts-item` 模式：左组 `photoIds[0..k-1], marker: oldMarker`，右组 `photoIds[k..end], marker: null`。
- 若 `photoId` 位于 `groups[g].photoIds[0]` 且 `g > 0`：
  - 若两相邻组之间不存在 Marker 阻隔（`marker-ends-item` 下 `groups[g-1].markerPhotoId === null`，或 `marker-starts-item` 下 `groups[g].markerPhotoId === null`），则将 `groups[g]` 合并回 `groups[g-1]`（即撤消手工分界线）。

### 2.4 Step 3 组内与跨组纠错操作
- **`setCoverPhoto(groupId, photoId)`**：将 `photoId` 从 `photoIds` 当前位置移至 `photoIds[0]`（若前面有 discarded 图，则成为第一个 active 图且置于 `photoIds[0]`），同时 `coverPhotoId = photoId`，其余照片保持相对顺序不变。
- **`reorderGroupPhotos(groupId, fromIndex, toIndex)`**：仅调整组内 `photoIds` 顺序；若拖到索引 `0` 且为 `active`，同步更新 `coverPhotoId` 为新的首个 `active` 照片（保证“导出序列的第 1 张永远等于 Cover”，视觉与导出 100% 一致！）。
- **`moveBoundaryPhotoToPrev(groupId)`**：取 `groups[g]` 第一张非 marker 照片移至 `groups[g-1].photoIds` 末尾（`g > 0`）；双方各自的 `markerPhotoId` 保持不变。
- **`moveBoundaryPhotoToNext(groupId)`**：取 `groups[g]` 最后一张非 marker 照片移至 `groups[g+1].photoIds` 头部（`g < len - 1`）；双方各自的 `markerPhotoId` 保持不变。
- **`mergeWithPreviousGroup(groupId)`**：将 `groups[g].photoIds` 追加至 `groups[g-1].photoIds`；若 `groups[g-1].markerPhotoId === null` 而 `groups[g].markerPhotoId !== null`，则继承之；若两者均有 Marker，则将 `groups[g].markerPhotoId` 转为 `discarded` 并追加到 `groups[g-1].photoIds` 末尾（守恒不丢图，且 UI 给出 Toast 提示）。
- **`splitGroupBeforePhoto(groupId, photoId)`**：Step 3 中点击 `Split New Item Here` 时复用 `toggleManualBreak` 的切分逻辑，在 `photoId`（`k > 0`）之前拆出新件组，不排除任何照片。
- **`removeEmptyGroup(groupId)`**：仅对有效图数 `active === 0` 且当前总组数 `> 1` 的空组可用；若该空组内仍挂有 `discarded` 照片或孤立 `markerPhotoId`，删除前先将其迁移至相邻组（优先 `groups[g-1]`，否则 `groups[g+1]`）：`discarded` 原样并入相邻组 `photoIds`，孤立 `markerPhotoId` 在相邻组无 Marker 时继承为 Marker、否则转为 `discarded` 并入相邻组 `photoIds`，确保删除空组后依然 100% 满足守恒不变量。
- **`switchSplitMode(state, newMode)`**：按当前扁平序列提取所有 `role === 'marker'` 的照片位置重新生成分组，并通过**锚点匹配**保留已有 SKU（优先按相同 `markerPhotoId` 匹配，其次按 `photoIds` 最大交集匹配）。

---

## 3. 旋转与 1:1 / 3:4 防裁切留白数学契约（`src/core/aspectMath.ts`）

> **核心承诺**：任何情况下 **0 像素裁切（Zero Cropping）**，确保服装全貌与量尺刻度完整保留。

设浏览器按 EXIF 方向解码后得到原始宽高 `(rawW, rawH)`，用户手动旋转角度为 `rotation ∈ {0, 90, 180, 270}`，最大输出边长限制为 `maxEdge ∈ {2048, 3000}`，安全像素总上限 `MAX_PIXELS = 16_000_000`。

1. **计算旋转后朝向尺寸 `(rotW, rotH)`**：
   - 若 `rotation === 90 || rotation === 270`：`rotW = rawH, rotH = rawW`；
   - 否则：`rotW = rawW, rotH = rawH`。

2. **计算留白前包围画布 `(boxW, boxH)`**（最小包含矩形，不裁切任何像素）：
   - **`preset === 'original'`**：
     - `boxW = rotW`，`boxH = rotH`。
   - **`preset === '1:1'`**（方图留白）：
     - `side = Math.max(rotW, rotH)`；
     - `boxW = side`，`boxH = side`。
   - **`preset === '3:4'`**（Poshmark 竖图留白，目标宽高比 `3 / 4 = 0.75`）：
     - 若 `rotW / rotH > 3 / 4`（图偏宽，如横拍或方图 → 上下补白）：
       `boxW = rotW`，`boxH = Math.round(rotW * 4 / 3)`；
     - 否则（图偏细长，如 9:16 竖屏拍 → 左右补白）：
       `boxH = rotH`，`boxW = Math.round(rotH * 3 / 4)`。

3. **统一等比缩放钳位（防止超出 `maxEdge` 或 Safari 16.7MP 上限）**：
   - `scaleEdge = Math.min(1, maxEdge / Math.max(boxW, boxH))`
   - `scalePixels = Math.min(1, Math.sqrt(MAX_PIXELS / (boxW * boxH)))`
   - `scale = Math.min(scaleEdge, scalePixels)`
   - 最终画布尺寸：
     - `canvasW = Math.max(1, Math.round(boxW * scale))`
     - `canvasH = Math.max(1, Math.round(boxH * scale))`
   - 最终绘制图像尺寸（居中放置）：
     - `drawW = Math.max(1, Math.round(rotW * scale))`
     - `drawH = Math.max(1, Math.round(rotH * scale))`
     - `offsetX = Math.floor((canvasW - drawW) / 2)`
     - `offsetY = Math.floor((canvasH - drawH) / 2)`

4. **直通判定（`shouldPassthrough`）**：
   - 仅当 `effectivePreset === 'original' && rotation === 0` 时返回 `true`，直接拷贝原始文件字节写入 ZIP，保持原始格式与 100% 原始画质。
   - 否则用 `#FFFFFF` 填满 `(canvasW, canvasH)`，以画布中心做旋转变换并居中绘制原图，编码为 `image/jpeg`（quality `0.92`）。

5. **应用范围判定（`resolveEffectivePreset`）**：
   - 每件商品的 `preset = group.aspectOverride ?? exportConfig.defaultAspect`；
   - `scope = group.aspectScopeOverride ?? exportConfig.defaultAspectScope`；
   - 若 `scope === 'cover-only'` 且当前照片不是该组 `coverPhotoId`，则该张照片的 `effectivePreset = 'original'`（但仍会正常应用其自身手动 `rotation`）。

---

## 4. SKU 清洗、校验与命名契约（`src/core/sku.ts`）

### 4.1 SKU 列表解析（`parseSkuListText`）
- 按 `\r?\n` 分行，去除每行首尾空白，过滤空行。
- 若输入为 CSV 文本（含逗号），每行仅取第一列（支持双引号包裹的 CSV 字段）。
- 若第 1 行清洗后大小写不敏感等于 `'sku'`、`'sku_id'` 或 `'item_sku'`，自动判定为表头并跳过。

### 4.2 操作系统安全目录名派生（`sanitizeSkuForPath`）
输入原始 `skuRaw`：
1. `trimmed = skuRaw.trim()`；若为空则返回 `''`（非合法 SKU）。
2. 将 Windows/macOS 非法路径字符 `/ \ : * ? " < > |` 及 ASCII 控制字符（`0x00–0x1F`）替换为 `-`。
3. 将连续空白字符折叠替换为 `_`。
4. 将连续多个 `-` 合并为单个 `-`，并剥离首尾的 `.` 与 `-`（防止隐藏文件或 Windows 尾点非法目录）。
5. 若结果大小写不敏感命中 Windows 设备保留名（`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`），自动追加后缀 `_SKU`。
6. 最大长度截断为 `64` 字符。

### 4.3 冲突检测规则
导出前必须同时检测以下两类重复（任一命中即**阻断导出**）：
1. **原始 SKU 重复**：`sku.trim().toLowerCase()` 在多组中重复出现；
2. **安全目录名碰撞**：不同原始 SKU 经 `sanitizeSkuForPath` 后 `skuSafe.toLowerCase()` 相同（例如 `A/1` 与 `A-1` 均变为 `A-1`，在 macOS/Windows 解压 ZIP 时会发生文件夹互相覆盖！）。

---

## 5. 导出 ZIP 结构与 CSV Schema 冻结

### 5.1 ZIP 目录结构
导出文件名：`packsku_<YYYYMMDD_HHmm>.zip`（本地时间）  
ZIP 内部顶级目录：`packsku_<YYYYMMDD_HHmm>/`

```text
packsku_20261212_2045/
├── manifest.csv                 # 按 SKU 汇总（1 行 = 1 件商品，可直接贴入上架表格）
├── photo_mapping.csv            # 逐图精确溯源（1 行 = 1 张导出图片）
├── UK-101/
│   ├── UK-101_01.jpg            # 严格为确认的主图 (Cover)
│   ├── UK-101_02.jpg
│   └── ...
└── UK-102/
    ├── UK-102_01.jpg
    └── ...
```

### 5.2 图片编号与扩展名规则
- 组内仅导出 `role === 'active'` 的照片，**严格保持 `photoIds` 中过滤后的顺序**，且 **`coverPhotoId` 必位于第 1 位（序号 `01`）**。
- 序号位数：`padWidth = activeCount >= 100 ? 3 : 2`（常规 1–99 张为 `01`, `02`, ..., `99`）。
- 文件扩展名：
  - 走快速直通（未旋转且 `effectivePreset === 'original'`）时，保留原格式 `.jpg`（`.jpeg` 统一规范为 `.jpg`）或 `.png`；
  - 经过旋转或留白重编码时，统一输出 `.jpg`。
- 完整文件名：`<sku_safe>_<index>.<ext>`（例：`UK-101_01.jpg`）。

### 5.3 `manifest.csv` 列契约（UTF-8，RFC 4180 转义）

1 行对应 1 个导出 SKU，列名与顺序严格冻结：

| 列名 | 类型/示例 | 说明 |
|---|---|---|
| `item_index` | `1` | 1-based 导出序号 |
| `sku` | `UK-101` | 用户录入的原始 SKU（trim 后） |
| `sku_folder` | `UK-101` | ZIP 内实际文件夹名（`sku_safe`） |
| `photo_count` | `11` | 本件实际导出商品图张数（不含 marker 与 discarded） |
| `cover_file` | `UK-101/UK-101_01.jpg` | 主图在 ZIP 根内的相对路径 |
| `ordered_files` | `UK-101/UK-101_01.jpg \| UK-101/UK-101_02.jpg \| ...` | 全部导出图的相对路径，用 ` \| `（空格+竖线+空格）分隔 |
| `excluded_marker_file` | `IMG_0012.JPG` | 本件排除的原始标记图文件名（无则为空） |
| `discarded_files` | `IMG_0007.JPG` | 本件丢弃的原始废片文件名，多张用 ` \| ` 分隔（无则为空） |
| `aspect_preset` | `3:4` | 本件生效的比例预设（`original` / `1:1` / `3:4`） |
| `aspect_scope` | `all` | 生效范围（`all` / `cover-only`） |

### 5.4 `photo_mapping.csv` 列契约（1:1 零漏图审计表）

1 行对应 ZIP 内 1 张实际导出的商品图：

| 列名 | 类型/示例 | 说明 |
|---|---|---|
| `sku` | `UK-101` | 所属原始 SKU |
| `sku_folder` | `UK-101` | 所属安全文件夹名 |
| `position` | `1` | 组内 1-based 顺序号 |
| `is_cover` | `true` / `false` | 是否为主图（`position === 1` 必为 `true`） |
| `output_path` | `UK-101/UK-101_01.jpg` | ZIP 根内输出相对路径 |
| `original_filename` | `IMG_0001.JPG` | 对应原始文件名 |
| `rotation_deg` | `0` | 施加的手动旋转角度（`0`/`90`/`180`/`270`） |
| `aspect_applied` | `3:4` | 该张图实际执行的比例（`original`/`1:1`/`3:4`） |
| `passthrough` | `false` | 是否走了无重编码字节直通（`true`/`false`） |

> **CSV 安全规则**：对含 `,`、`"`、`\n`、`\r` 的单元格按 RFC 4180 双引号包裹并双写内部 `"`；对输出表采用标准 UTF-8（首行不含冗余解释行，方便 Excel / Google Sheets / Crosslist 工具直接导入）。

---

## 6. 导出前完整性审计规则（`src/core/integrity.ts`）

导出按钮仅在 `report.canExport === true`（即 `blockingIssues.length === 0`）时可用。

### 6.1 强制阻断项（`BlockingIssue`）
1. `CONSERVATION_MISMATCH`：
   - 必须同时满足：
     - `totalImported === exportedActiveCount + excludedMarkerCount + discardedCount`
     - 所有组内照片 ID 与 `markerPhotoId` 构成 `Object.keys(photosById)` 的严格无重复全覆盖划分。
2. `NO_EXPORTABLE_ITEMS`：批次内没有任何可导出商品组。
3. `EMPTY_SKU`：存在 `sku.trim() === ''` 的件组（返回 `groupId` 支持一键跳转）。
4. `DUPLICATE_SKU`：存在大小写不敏感重复的原始 SKU 或碰撞的 `sku_safe`（列出全部冲突 `groupId`）。
5. `EMPTY_GROUP`：存在有效图张数 `activePhotoIds.length === 0` 的件组。
6. `INVALID_COVER`：存在 `coverPhotoId` 未指向该组有效 `active` 照片的件组。
7. `MARKER_LEAK_DETECTED`：防御性断言——任何待导出列表内严禁出现 `role === 'marker'` 或 `role === 'discarded'` 的照片。

### 6.2 非阻断警告项（`WarningIssue`）
1. `SINGLE_PHOTO_ITEM`：某件组仅含 1 张有效图（提醒确认是否误切）。
2. `MISSING_MARKER`：当批次中已有至少 1 组使用 Marker 时，提示个别组未绑定 Marker（如末尾遗留组）。
3. `SKU_SANITIZED`：某件 SKU 含特殊字符，文件夹名已自动清洗改写（告知实际文件夹名）。
