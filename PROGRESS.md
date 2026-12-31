# wzt.hk 优化进度

分支 `feat/ai-house-ledger`，起点 `d4e3f10`。仅本地改动。回归测试使用临时 Miniflare、测试身份与样本，没有连接生产、部署或执行远程迁移。

## 1 · 全站清单与入口

- 盘点 79 个模板，记录外部 Worker 边界。统一表情包入口和 canonical，修正空画廊链接，限制子域应用路由。旧粘贴板保留独立访问，提示切换。航班录入接入可选的真实查询，禁用演示结果。补完原先截断的导航测试。
- 文件包括 `docs/site-inventory.md`、`src/middleware.ts`、`src/pages/{memes/index,pasteboard,admin/flights}.astro`、`scripts/test-navigation.mjs`。
- `npm run check` 通过（0 错误、0 警告），`npm run build` 通过。Wrangler 默认日志目录只读，后续日志改写临时目录。放行本机临时端口后 `node scripts/test-navigation.mjs` 通过。
- 遗留为旧粘贴板排空、外部 Worker 绑定和进程协议核实。未调用真实航班提供商。城市写接口保留，地点入口先做只读。

## 2 · 改址收尾

- 账本详情用 `#edit` 展开共用表单，保存后重读详情。小屋归并到账本，旧址保留有效分类。AI 提纲迁到 `/admin/travel?new=ai`，保留手写、预览、确认。三种旧址鉴权后 302，登录支持编辑片段。
- 修改 `src/pages/admin/{house,login,ledger/*,ledger/[id]/edit,travel/index,travel/generate}.astro`、`src/components/{LedgerForm,TripGenerator}.astro`、`src/server/admin-navigation.ts`、`docs/ai-house-ledger.md`、`scripts/test-navigation.mjs`。
- `npm run check`、`npm run build`、导航回归均通过，含已实现的 KB 分类、canonical、无效分类 404、航班短址、尾斜杠、HEAD 和登录回跳。
- 遗留为部署前离线核实历史行程是否占用 flights、generate 两个保留 ID。无数据库修改。

## 3 · 地点与关联（方案批次 5）

- 旅行导航新增只读地点，支持筛选、分页、来源锚点、草稿标识、日期精度、照片数，汇总目的地、活动、起降机场及城市收藏。强制真实会话。页面不依赖新表。
- 新增 `src/pages/admin/places.astro`、`src/server/{place-data,import-places}.ts` 和 `migrations/0018_entities.sql`。调整 `src/layouts/AdminLayout.astro`、`src/server/admin-navigation.ts`、`src/pages/admin/travel/[slug].astro`、`scripts/test-navigation.mjs`。
- `npm run check` 和 `npm run build` 均通过。隔离测试通过，含迁移前打开、同城两次西门町、异地同名、草稿隔离、重复建表和导入。二次新增实体、来源、关系均为 0，已驳回状态保持。
- 新迁移只建三表。导入函数仅显式调用，未在任何实际库应用。初次导入只补缺，不自动覆盖已有映射或同步改名。人工审核及公开地点未开放。

## 4 · 统一搜索（方案批次 6）

- 新增全站搜索页、头部快捷预览、后台独立搜索与分页。公开检索中文地名、行程日、活动、笔记正文、航班号、机场、公开链接。管理员搜索笔记、行程和账本。公共查询即使带登录 Cookie 也不读后台内容。
- 文件为 `src/server/{search,admin-navigation}.ts`、`src/pages/{index,search/index,admin/search}.astro`、`src/pages/api/search.ts`、`src/components/{SearchDialog,SearchResults}.astro`、`src/layouts/{BaseLayout,AdminLayout}.astro`、`scripts/test-navigation.mjs`。
- 首次隔离测试发现 D1 联合查询分支数限制，分组后重跑 `npm run check`、`npm run build` 和导航、地点、搜索回归全部通过。覆盖正文同日更新、撤回、中文、锚点、全角航班号、月份精度、私有内容及已登录公开访问。
- 使用 D1 请求级临时检索集合，同一次 SQL 中按权限从源表重建，结束即丢弃，无长期副本或清库操作。正文子串查询仍会扫描原表，规模扩大后按实测考虑持久索引。

## 5 · 全站巡检与修复

- 修复笔记、行程、城市创建缺省公开及更新漏字段，补上草稿、精选、严谨、活动地址和分钟输入。修复日期排序选中按钮、航班时区偏移和机场占位覆盖。公开页面不再展示座位、备注、预订链接、行程待办。缺失详情原地 404，草稿不挂公开链接。
- AI 行程由预览后一次提交，D1 批量写入，失败回滚、重复标识 409、强制草稿，地点名进备注，不自动发送给地理编码服务。修复超长表单和移动排版、搜索弹窗 Escape。粘贴板不再回放本地缓存，校验链接协议，隐藏标签页暂停轮询。
- 新上传原件和派生图均存放在 `private/photos/`。经当前来源权限检查后只提供登记过的派生图，城市照片仅管理员可见。旧图与静态历史附件按来源检查，转图失败不返原件。主站配置补上 `run_worker_first`，粘贴板单独构建不再携带旧图。减少列表读取的正文、照片和航班原始字段，行程详情分组避免重复全表过滤。
- 主要文件为 `src/server/{content-input,trip-import,database,media,photo-access}.ts`、`src/{middleware,worker}.ts`、`src/lib/{content,flight-data}.ts`、`src/pages/{admin,api,media,flights,travel,pasteboard*}` 下相关模板和接口、`src/components/{FlightMap,LedgerForm,SearchDialog,TravelCard,TravelEvent,TripGenerator}.astro`、`src/styles/global.css`、`wrangler.jsonc`、`astro.config.mjs`、`public-pasteboard/favicon.svg` 和 `scripts/test-{navigation,browser,links,publishing,trip-import,flight-form,ntu,study}.mjs`。
- `npm run check` 通过（0 错误、0 警告），`npm run build` 和单独的粘贴板构建通过。临时 D1/R2、发布撤回、导入失败回滚、重复提交、NTU、Study、Runner、行程 API 均通过。更新 NTU 旧断言以匹配已有 #settings 入口。本地检查 43 个页面、20 个锚点，离线 Chromium 1280/360 宽度实测快捷键、弹窗、账本编辑保存、草稿新建、横向溢出通过。浏览器运行时仅安装到 /tmp。
- 遗留为部署时核实旧图路径和历史静态资源命中、清理可控的旧 CDN 缓存。已下载内容、旧浏览器缓存无法由服务端收回。测试阻断外网，未实连地图瓦片、图片转换、AI 或学校服务。

## 6 · 小屋派活、旅行统计、笔记主题

- 在管理中心和账本接入 `/admin/tasks`，通过 `POST /api/admin/tasks` 登记任务、查未结记录，进入账本编辑进度和交付物。重复请求返回同一条记录，同一 ID 不同内容返回 409。任务由人跟进，不会自动调用模型或外部进程。
- 新增 `/admin/stats`，按年查看行程、航班、常用机场和路线。缺失日期单列，里程和时长只统计有记录的值。新增 `/topics/`，按已发布文章的标签和共同标签浏览，在笔记列表和正文中接入。
- 最终排查补充两处校验。框架转图只接受编译资源，防止历史附件脱离发布状态检查和进入长缓存。粘贴板收到非对象 JSON 返回 400。
- 主要文件为 `src/pages/{admin/index,admin/tasks,admin/stats,kb/index,kb/[slug],topics/index}.astro`、`src/pages/api/{admin/tasks,pasteboard/index}.ts`、`src/server/{admin-navigation,ledger,travel-stats}.ts`、`src/lib/topics.ts`、`src/middleware.ts`、`src/layouts/AdminLayout.astro`、`scripts/test-{navigation,features,browser,study,pasteboard,publishing}.mjs`、`docs/{ai-house-ledger,site-inventory}.md`。
- 本批和最终复验的 `npm run check`、`npm run build`、`git diff --check` 均通过。Astro 报 0 错误、0 警告、11 条提示，涉及导入使用判断与旧浏览器剪贴板回退。临时 D1/R2 上的导航、搜索、地点、发布、导入、任务、统计、主题、NTU、Study、Runner 和行程 API 回归通过。检查 52 个本地页面、21 个锚点，离线 Chromium 在 1280、768、360、320 像素宽度通过。独立粘贴板构建、频道隔离、文件下载和到期测试通过。最后已重新构建主站，`dist` 对应 `wzt-hk-preview`。
- 本批没有新增迁移。全程仅新增主站 `migrations/0018_entities.sql`，无部署、远程迁移或生产数据操作。旧粘贴板尚未排空核实，维持原址读写下载。外部依赖、主站绑定、历史图片、备份和两套构建的交接事项见 [站点清单](docs/site-inventory.md#本地复验与发布边界)。
