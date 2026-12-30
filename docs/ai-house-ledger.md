# AI 小屋账本

Phase 1 将任务与产出记录保存在 D1 的 `deliverables` 表。`migrations/0015_deliverables.sql` 定义字段、枚举约束和更新时间索引；`src/server/ledger.ts` 负责校验与数据库操作。记录 ID 是服务端生成的 UUID，创建和更新时间使用 UTC ISO 字符串。

管理中心提供「小屋账本」和「AI 小屋」入口。`/admin/ledger` 可按标题、状态与分类筛选，详情页显示结论、Markdown 和外部链接，另有新建、编辑及删除。`/admin/house` 是 Phase 2 计划的占位页，没有派活能力。CRUD API 为 `GET/POST /api/admin/ledger` 和 `GET/PATCH/DELETE /api/admin/ledger/:id`；PATCH 接收完整记录字段，不是部分字段合并。

## 安全

账本、小屋及账本 API 必须拥有现有 admin 会话，未登录的页面跳转登录，API 返回 401；这些路径即使设置 `DISABLE_ADMIN_AUTH=true` 也不会跳过验证。写操作沿用中间件的同源和 CSRF token 检查。页面和账本 API 禁止缓存。D1 查询使用绑定参数，服务端校验必填字段、枚举、长度与 HTTP(S) 外部链接。Markdown 禁止原始 HTML 和图片加载，仅允许 HTTP(S) 链接，防止脚本及远程图片访问。记录不进入公开首页、搜索索引或公开接口。

本地预览也需要登录：不要设置 `DISABLE_ADMIN_AUTH=true`，通过本地 `.dev.vars` 配置 `ADMIN_PASSWORD_HASH`（可用 `npm run admin:password` 生成；不要提交密码或该文件）。启动后通过 `/admin/login` 登录。具体已有配置见仓库文档。

## 本地运行

1. `npm install`（如依赖尚未安装）。
2. `npm run cf:migrate:local` 只应用本地 D1 migration。
3. 可选：`npx wrangler d1 execute DB --local --file=examples/ai-house-ledger-seed.sql` 写入三条本地示例。示例仅包含题目及已知状态，正文和结论可自行补充。
4. `npm run dev`，访问终端显示的本地地址并登录 `/admin/login`。也可先 `npm run build` 再 `npm run cf:dev` 使用 Workers 本地预览。

不要对生产数据库运行示例或 remote migration；本期没有部署。

## Phase 2

- 迁入 3D 小屋场景，保持账本可独立使用。
- 设计有鉴权的派活接口、任务状态流转和失败重试，并为模型调用增加额度限制及防刷。
- 将文件存入 R2 的私有命名空间，经鉴权接口读取；设计对象授权、大小和类型限制、清理机制，不能沿用公开媒体地址。
