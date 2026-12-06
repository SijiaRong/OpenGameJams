# OpenGameJams 微信小程序

给高校社团、独立游戏开发者社区和创客空间使用的 Game Jam 微信平台。平台统一维护小程序和后端。组织者在平台内办活动，参赛者和观众从同一张活动页参加，赞助商可以向开放合作的活动提交意向。

[产品方向](docs/product-direction.md) · [产品调研](docs/product-research/README.md) · [首页与子页设计](docs/design/README.md) · [Mac 本地验收与部署交接](docs/pilot-acceptance.md)

## MVP 功能

- 游客浏览已发布活动。组织者从 Jam 日程模板建草稿、预览、提交审核，审核通过后分享活动。组织者可复办已有活动、更新日程和场地、发布通知与回顾。
- 平台审核员可发布、退回或下架活动，有审核记录。参赛者可报名或撤回，按活动设置由发起人确认或即时确认。观众可查看展示，活动需要时可开放独立预约名额。
- 赞助商浏览开放合作的活动，提交资源意向。发起人与赞助方线下确认后记录确认和交付。报名名单和合作联系方式按权限返回。
- 组织者可在原生编辑页编排封面、图文及问答。同一草稿可授权 Agent 通过 CLI 编辑，发布仍使用现有审核流程。

## 本地运行

需要 Node.js 24 和微信开发者工具。小程序使用微信原生页面，API 使用 Node.js 和 SQLite，无需安装项目依赖。

```sh
npm run demo
```

微信开发者工具导入整个项目目录，使用「测试号」，并在本地调试设置启用「不校验合法域名 …」。点击编译后，从「我的」选择发起人、审核员、参与者或赞助商演示身份。切换身份前先退出登录。演示 API 只监听 `127.0.0.1:8787`，数据保存在 `data/demo.sqlite`。

```sh
npm test
```

测试涵盖微信登录和会话、活动审核、参赛及观众名额、赞助权限与交付、旧数据迁移。微信服务响应在测试中模拟。测试命令会在回环地址启动临时 HTTP 服务。

## 用 Agent 编辑活动页

打开草稿详情的「Agent 编辑权限」，复制活动 ID 和编辑令牌。以环境变量配置 `OGJ_API_URL` 和 `OGJ_EDITOR_TOKEN`。本地演示的 API 地址是 `http://127.0.0.1:8787`。

```sh
npm run --silent ogj -- show "$OGJ_EVENT_ID" > page.json
# 按活动需要编辑 coverUrl 和 contentBlocks，保留 contentRevision
npm run --silent ogj -- save "$OGJ_EVENT_ID" page.json
npm run --silent ogj -- preview "$OGJ_EVENT_ID" > preview.html
```

原生小程序可用「预览详情」查看未保存修改。CLI 的 `preview` 输出已保存的草稿预览。首版封面和区块图片使用已托管的 HTTPS 图片地址。令牌只授权指定草稿的图文编辑，24 小时后过期。组织者可随时撤销，提交审核也会撤销令牌。

集成方可直接使用 `GET /api/jams/{id}/editor` 读取草稿和版本，或用 `PUT /api/jams/{id}/editor` 提交 `contentRevision` 及要修改的 `coverUrl`、`contentBlocks`。两种请求都接受 `Authorization: Bearer <编辑令牌>`。遇到 409 时应重新读取最新版本并合并修改。[GUI 操作和 Agent 技能](.agents/skills/open-game-jams-page/SKILL.md)

生产测试域名计划使用 `actionl.ink` 的独立路径或子域。真实 AppID、部署地址、微信域名和提审配置见 [部署交接](docs/pilot-acceptance.md#mac-agent-部署交接)。
