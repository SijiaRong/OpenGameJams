# OpenGameJams 微信小程序

给高校社团、独立游戏开发者社区和创客空间使用的 Game Jam 微信平台。平台统一维护小程序和后端。组织者在平台内办活动，参赛者和观众从同一张活动页参加，赞助商可以向开放合作的活动提交意向。

[产品方向](docs/product-direction.md) · [产品调研](docs/product-research/README.md) · [首页与子页设计](docs/design/README.md) · [三阶段开发与验收](docs/jam-lifecycle.md) · [订阅配置](docs/reminders.md) · [Mac 本地验收与部署交接](docs/pilot-acceptance.md)

## 页面一览

以下截图记录 PR #1 的页面，来自本地演示环境（`npm run demo`），页面使用小程序的实际代码和样式渲染。活动、昵称和时间都是演示数据。

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/images/screens/home.png" width="240" alt="首页"><br><b>首页</b><br>浏览已发布活动，发起或赞助活动</td>
    <td align="center" width="33%"><img src="docs/images/screens/jam-schedule.png" width="240" alt="活动详情与赛程"><br><b>活动详情 · 赛程</b><br>各阶段按时间排列，标出进行中和下一步</td>
    <td align="center" width="33%"><img src="docs/images/screens/jam-signup.png" width="240" alt="报名与外部登记"><br><b>报名 · 外部登记 · 展示</b><br>报名状态、必办登记和观众预约</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/images/screens/jam-updates.png" width="240" alt="活动动态"><br><b>活动动态</b><br>改了赛程会自动发布更新通知</td>
    <td align="center"><img src="docs/images/screens/jam-checkin.png" width="240" alt="现场签到"><br><b>现场签到（组织者、签到员）</b><br>按参赛和观众分开，逐人签到</td>
    <td align="center"><img src="docs/images/screens/edit-stages.png" width="240" alt="编辑赛程"><br><b>编辑活动 · 赛程</b><br>用模板生成阶段，可增删和调整时间</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/images/screens/sponsors.png" width="240" alt="赞助活动"><br><b>赞助活动</b><br>赞助商查看开放合作的活动并提交意向</td>
    <td align="center"><img src="docs/images/screens/review.png" width="240" alt="活动审核"><br><b>活动审核</b><br>平台审核员处理待发布的活动</td>
    <td align="center"><img src="docs/images/screens/account.png" width="240" alt="我的"><br><b>我的</b><br>账号、发起和参与的活动</td>
  </tr>
</table>

## 角色与主要流程

| 角色 | 能做什么 | 主要页面 |
| --- | --- | --- |
| 组织者 | 用模板建活动、编排赛程和主题，提交审核；发布后管理报名、签到员、现场签到和动态，复办下一场 | 首页「发起活动」、编辑活动、活动详情 |
| 参赛者 | 从分享进入活动页，报名并查看确认状态、赛程、主题和必办登记 | 活动详情、我的 |
| 观众 | 从「查看展示」找到展示时间和地点，需要时预约名额，赛后看作品链接 | 活动详情 |
| 签到员 | 由组织者按账号编号添加，在活动现场为已确认的报名签到 | 活动详情「现场签到」 |
| 赞助商 | 浏览开放合作的活动，提交资源意向，查看处理进度 | 赞助活动、活动详情 |
| 平台审核员 | 审核待发布活动，可通过、退回或下架，全程留痕 | 活动审核 |

活动状态按这条路线变化：草稿 → 待审核 →（退回后修改再提交）→ 已发布。已发布的活动在页面上依次显示为报名中、报名结束、进行中、已结束；组织者可以取消，平台可以下架。

## 项目结构

```text
apps/
  miniprogram/   微信原生小程序：首页、活动详情、编辑、审核、赞助、我的、活动专页
  api/           Node.js + SQLite 后端：登录、活动流程、报名签到、赞助、活动专页渲染，测试在 *.test.mjs
  cli/           ogj 命令行，供 Agent 用编辑令牌修改草稿和上传活动专页
docs/            产品方向、调研、设计原型、开发计划、部署交接和办赛条款
examples/        活动专页 SDK 示例
.agents/skills/  给 Agent 用的活动页编辑技能
```

## 组织一场 Jam

1. 在活动编辑页设置起止、揭题、截稿和展示时间。平台审核通过后，在活动详情的「办赛工作台」配置报名问题，再分享活动。第一位有效报名后锁定表单。
2. 已确认选手可以主动公开技能、订阅提醒、生成签到码。开赛后在「我的队伍」建队或接受队长邀请，个人也建一队。账号编号从「我的」复制。
3. 队长在「交稿与展厅」提交 HTTPS 试玩链接，改稿保留旧记录。主办方在「收件与发布」检查未交名单、退回或批准。截稿后按队审批一次性补交。每次改稿重新送审。
4. 达到截稿及展示时间后，主办方逐件公开获作者授权的作品，在「现场、排期与统计」安排演示。展示型活动可直接在结束后发布回顾。
5. 竞赛型活动另开「评奖管理」。配置奖项与维度，按账号分配作品。评委从「我的评审」找到活动，在评奖页打分。主办方选择获奖作品，复核并公布。公开结果与展厅保留在原活动页。

游戏包由作者自行托管，提交历史只保留当时的链接和资料。外部投稿工具需自行设置截止。微信订阅需要正式环境配置，演示模式不发送消息。

## MVP 功能

- 游客浏览已发布活动。组织者从 Jam 日程模板建草稿、预览、提交审核，审核通过后分享活动。组织者可复办已有活动，赛程按新的开始时间换算，主题和签到员不复制。
- 赛程按签到、揭题、组队、作品提交截止、公开展示和自定义阶段编排，活动页标出进行中和下一步。主题在揭题阶段前仅发起人和审核员可见，揭晓后锁定。发布后修改地点、时间、赛程、其他安排或外部登记，会自动发布更新通知并显示安排更新时间。
- 上级赛事要求外部登记时，报名区显示必办登记链接和说明。
- 发起人可按账号编号添加本场签到员。发起人和签到员在活动开始前 24 小时至结束期间为已确认报名逐人签到，签到员只看到已确认名单。发起人可把名单复制到表格。
- 平台审核员可发布、退回或下架活动，有审核记录。参赛者可报名或撤回，按活动设置由发起人确认或即时确认。观众可从「查看展示」找到展示时间、地点和赛后作品链接，活动需要时可开放独立预约名额。发起人和审核员可隐藏单条动态。
- 赞助商浏览开放合作的活动，提交资源意向。发起人与赞助方线下确认后记录确认和交付。报名名单和合作联系方式按权限返回。
- 组织者可在原生编辑页编排封面、图文及问答。同一草稿可授权 Agent 通过 CLI 编辑，发布仍使用现有审核流程。
- 组织者可通过活动专页 SDK 上传自己的布局，用平台组件展示赛事、主办方、合作方和报名。

## 本地运行

需要 Node.js 24 和微信开发者工具。小程序使用微信原生页面，API 使用 Node.js 和 SQLite。

```sh
npm ci
npm run demo
```

微信开发者工具导入整个项目目录，使用「测试号」，并在本地调试设置启用「不校验合法域名 …」。点击编译后，从「我的」选择发起人、审核员、参与者、队友、个人选手、评委或赞助商演示身份。切换身份前先退出登录。演示 API 只监听 `127.0.0.1:8787`，数据保存在 `data/demo.sqlite`。

```sh
npm test
```

测试涵盖微信登录和会话、活动审核、参赛及观众名额、赛程与主题揭晓、安排更新通知、签到员与签到、动态隐藏、赞助权限与交付、旧数据迁移。微信服务响应在测试中模拟。测试命令会在回环地址启动临时 HTTP 服务。

## 用 Agent 编辑活动页

打开草稿详情的「Agent 编辑权限」，复制活动 ID 和编辑令牌。以环境变量配置 `OGJ_API_URL` 和 `OGJ_EDITOR_TOKEN`。本地演示的 API 地址是 `http://127.0.0.1:8787`。

```sh
npm run --silent ogj -- show "$OGJ_EVENT_ID" > page.json
# 按活动需要编辑 coverUrl 和 contentBlocks，保留 contentRevision
npm run --silent ogj -- save "$OGJ_EVENT_ID" page.json
npm run --silent ogj -- preview "$OGJ_EVENT_ID" > preview.html
```

原生小程序可用「预览详情」查看未保存修改。CLI 的 `preview` 输出已保存的草稿预览。封面和区块图片使用已托管的 HTTPS 图片地址。令牌限指定活动的草稿内容编辑，24 小时后过期。组织者可随时撤销，提交审核也会撤销令牌。

集成方可直接使用 `GET /api/jams/{id}/editor` 读取草稿和版本，或用 `PUT /api/jams/{id}/editor` 提交 `contentRevision` 及要修改的 `coverUrl`、`contentBlocks`。两种请求都接受 `Authorization: Bearer <编辑令牌>`。遇到 409 时应重新读取最新版本并合并修改。[GUI 操作和 Agent 技能](.agents/skills/open-game-jams-page/SKILL.md)

## 上传活动专页

从[示例专页](examples/activity-page/page.json)复制一个目录，按活动调整 `page.json`、HTML 和 CSS。沿用活动自己的 Agent 编辑令牌。

```sh
npm run --silent ogj -- page-status "$OGJ_EVENT_ID"
npm run --silent ogj -- page-upload "$OGJ_EVENT_ID" examples/activity-page 0
npm run --silent ogj -- page-preview "$OGJ_EVENT_ID"
```

把命令中的 `0` 换成 `page-status` 返回的 `revision`。`page-preview` 生成 15 分钟有效的网页预览链接。组织者也可在草稿详情打开「预览活动专页」。提交审核后，审核员可预览同一版本。通过后「查看活动专页」才会对公众开放。移除草稿专页可用 `page-clear` 并传入当前版本。

- `sdkVersion` 使用 `1`。`theme` 支持 `paper` 和 `arena`，两者共用适配手机的排版、可读字号和按钮规范。
- `sections` 中 `intro`、`organizer`、`partners`、`registration` 各需出现一次，可重新排序。赛事介绍使用活动资料中的正文。`organizer` 是唯一主办方，`partners` 可填写协办、赞助、媒体和场地，角色分别为 `cohost`、`sponsor`、`media`、`venue`。每项必填 `name`，可填 `logo`。暂时没有合作方时传 `[]`。
- 可加入最多四个 `custom` 区块，用 `htmlFile` 和 `cssFile` 引用目录内的文件。HTML 支持标题、正文、列表、图片和折叠说明。CSS 仅应用到所在区块。可在 `assets` 声明 PNG、JPEG 或 WebP 图片，映射到本地文件。HTML 的图片 `src` 和机构的 `logo` 使用该资源名。请填写 HTML 图片的 `alt`。
- 平台 SDK 决定可用报名入口和名额状态。在微信内，按钮会进入小程序原有的参赛或观众预约区域，由平台处理登录及报名。

其他接口使用同一个活动编辑令牌。`GET /api/jams/{id}/page-package` 读取版本与上传状态，`PUT` 提交 `{revision, package}`。可用 `package: null` 移除当前专页。API 接受直接内联的 `html`、`css` 和 Base64 图片数据。`POST /api/jams/{id}/page-preview` 返回预览链接及过期时间。页面包上传权限仅限草稿或已退回活动。

在正式环境，把 `OGJ_PAGE_ORIGIN` 设为微信小程序已配置的 HTTPS 业务域名，并在该域名代理 `/event-pages/` 到 API 服务。`wx.request` 仍使用原有 API 合法域名。正式开通前，用体验版在真机验证 WebView 和报名跳转。

正式部署与微信提审见 [部署交接](docs/pilot-acceptance.md#mac-agent-部署交接)。

## 开源许可

项目原创源代码、文档和示例采用 [GNU AGPL v3.0](LICENSE)。允许商用。分发修改版时须按 AGPL 提供相应源代码。修改程序并让用户通过网络与该版本交互时，须按第 13 条向这些用户提供获取相应源代码的方式。

Action&Link 品牌标识沿用其原有权利，AGPL 授权范围不包含该标识。设计原型中内嵌的 Lucide 图标保留其 [ISC 许可声明](docs/design/prototype/icons.css)。

## 官方平台办赛

通过 OpenGameJams 官方平台申请发布活动时，组织方需另行接受办赛条款。组织方须将 **Action&Link** 和 **OpenGameJams** 列为协办方或技术提供方，并让两者无偿享有与该活动其他同级协办方相同的权益。自行部署与使用项目源码适用上述开源许可。 [官方平台办赛条款](docs/event-terms.md)
