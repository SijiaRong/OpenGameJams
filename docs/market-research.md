# Game Jam 组织者工具市场调研

2026 年 12 月 6 日 · 桌面研究

本报告记录初期市场观察。平台统一负责小程序上线、组织者自助办活动及赞助合作的后续定位见 [OpenGameJams 产品方向](product-direction.md)。

## 结论

首版最值得验证的是**国内小型线下和混合 Game Jam 的活动协调成本**。面向独立开发者社区、高校社团和创客空间，让主办方从微信群分享一个小程序活动页，参与者在同一页完成报名、查看审核结果、获取准确的地点和赛程、回看照片及作品。已有通用工具能完成微信报名和签到，已有 Jam 平台能完成作品征集和评选。这个项目能否节省组织者时间，取决于活动状态和关键信息能否真正用一个入口维护和查找。 [活动行主办方帮助](https://media.huodongxing.com/2026/03/04/%E7%AE%A1%E7%90%86%E6%B4%BB%E5%8A%A8%E6%8C%87%E5%BC%95/) · [报名管家社群活动方案](https://www.bmguanjia.com/scene/community) · [CiGA Game Jam 2026](https://www.gmhub.com/jams/cgj2026) · [itch.io Jam 主办指南](https://itch.io/docs/creators/game-jams)

## 市场与用户

- **全球活动规模。** Global Game Jam（GGJ）2026 年活动覆盖 94 个国家、824 个线下及线上站点，39,197 名参与者共上传 9,874 款作品，采用官网后续调查公告口径。赛后自愿调查收到 3,535 份答卷，其中 83% 为线下参与，约 39% 首次参加 Game Jam。这些数字反映单个活动及其答卷样本。 [GGJ 2026 赛后调查](https://globalgamejam.org/news/global-game-jam-2026-jammer-survey-data)
- **国内活动形态。** CiGA 公告显示 2026 年 CiGA Game Jam 覆盖 12 城、20 多个线下站点，同时设线上总站；主办方在 GmHub 披露 2025 年有超过 3,000 名报名者、600 支以上队伍和 450 款以上 Demo。2026 年上海静安站由街道、行业联盟和企业共同落地，采用统一主题、本地现场组织、官方平台归档。国内既有 48 小时线下活动，也有机核 BOOOM 等持续数周的线上创作与展览型活动。 [CiGA 官网](https://www.ciga.me/) · [CiGA Game Jam 2026](https://www.gmhub.com/jams/cgj2026) · [上海静安站报道](https://www.shanghai.gov.cn/nw15343/20260706/94fa6867427248bf9afa2df06989ca45.html) · [2026 春季 BOOOMJam](https://www.gcores.com/articles/212429)
- **首批试点用户。** 招募已有微信群、每年至少办两次活动的高校游戏开发社团、独立开发者社区和创客空间。先选约 30–150 人的免费单站活动，覆盖线下与混合形式，分别了解主办人、现场志愿者、首次参加者和老参与者的工作流。这是试点筛选条件。现有材料可以确认活动供给和多阶段流程，国内小型主办方数量、工具渗透率、问题发生频率及付费意愿仍待调研。

## 生命周期痛点

| 阶段 | 可观察的工作流或事实 | 产品假设与优先级 |
| --- | --- | --- |
| 发起与邀请 | GGJ 的站点组织涉及本地负责人、场地、活动页面和通讯渠道。CiGA 通过官网及公众号发布活动，同时使用 GmHub 承载报名和作品。 [GGJ 举办指南](https://globalgamejam.org/running-jam) · [CiGA 官网](https://www.ciga.me/) · [CiGA 报名公告](https://www.ciga.me/blog/48-2024-ciga-game-jam) | 主办方维护活动页、邀请文案和群公告时可能重复填信息。**P0** 从模板发起活动，用同一张微信分享卡片分发，活动页面直接反映地点和日程变更。 |
| 报名与确认 | GGJ 的地方站有时另用本地报名系统。CiGA 的线上总站报名和线下站点审核是分开的，线下受容量约束。活动行已经支持名单审核、导出和电子票。 [GGJ 参与指南](https://globalgamejam.org/becoming-jammer) · [CiGA Game Jam 2026](https://www.gmhub.com/jams/cgj2026) · [活动行主办方帮助](https://media.huodongxing.com/2026/03/04/%E7%AE%A1%E7%90%86%E6%B4%BB%E5%8A%A8%E6%8C%87%E5%BC%95/) | 参加者可能把「已提交」当成「已确认」，主办方可能需要手工对名单和名额。**P0** 显示待审核、已确认、未通过和已取消，支持限额、撤回及管理名单。**P1** 按试点满员频率决定是否做候补自动递补。 |
| 行前指引与临时变更 | GGJ 建议安排欢迎台，提供标识、时刻表、行为准则及求助信息。规则、主题发布、提交与展示都有明确时点。 [GGJ 签到指南](https://global-game-jam.gitbook.io/ggj-manual/during-the-event-itself/check-in-and-registration) · [GGJ 赛程模板](https://global-game-jam.gitbook.io/ggj-manual/next-steps/structure-of-the-event) | 找场地入口、理解下一个环节和接收时间变更，可能是最常见的重复沟通。**P0** 同页提供地图、楼层和入口说明、行前清单、线上入口、时间表、带时间戳的置顶公告及联系人；临时改期继续使用原入口。 |
| 现场组队、签到与创作 | GGJ 建议签到管理。对线上 Jam 的 28 人访谈记录了临时团队按技能分工、跟进进度和快速反馈的需要。机核和 TapTap 已提供面向各自活动的组队入口。 [GGJ 签到指南](https://global-game-jam.gitbook.io/ggj-manual/during-the-event-itself/check-in-and-registration) · [线上 Jam 团队研究](https://guof.people.clemson.edu/papers/cscw21.pdf) · [机核 BOOOM 2025](https://site.gcores.com/booom2025/) · [TapTap 组队公告](https://www.taptap.cn/moment/843491518713957849) | **P0** 公布组队和创作的关键时点，提供线下签到名单及现有组队入口。**P1** 若访谈确认新手找队困难，再试技能标签、招募卡和二维码签到。研究直接覆盖线上团队，国内线下需求强度要单独验证。 |
| 提交与展示 | itch.io 支持截止时间、迟交、投票、评审及作品托管。GGJ 和 BOOOM 也有详细提交流程。 [itch.io Jam 主办指南](https://itch.io/docs/creators/game-jams) · [GGJ 数字作品上传指南](https://global-game-jam.gitbook.io/ggj-manual/during-the-event-itself/creating-projects-and-uploading-games/upload-tips) · [2026 春季 BOOOMJam](https://www.gcores.com/articles/212429) | **P0** 在活动页突出作品提交截止时间、要求和官方提交入口。回顾可呈现带封面和团队署名的作品链接，让已有平台继续处理文件和评选。 |
| 赛后照片与回顾 | GGJ 指南明确建议征得拍照与公开分享同意，过去也通过 Slack 收集站点照片；其 2026 年公告称会调整作品包长期归档范围，公开了持续托管成本。CiGA 与机核都有活动后的作品演示或展出。 [GGJ 拍照同意指南](https://global-game-jam.gitbook.io/ggj-manual/during-the-event-itself/check-in-and-registration) · [GGJ 照片协作指南](https://global-game-jam.gitbook.io/ggj-manual/test-group/guide-to-using-slack) · [GGJ 归档政策变更](https://globalgamejam.org/news/updating-our-global-game-jam-archive-policy) · [2026 春季 BOOOMJam](https://www.gcores.com/articles/212429) | **P0** 主办方在原页发布活动照片、作品入口和后续活动信息，照片发布时明确可见范围并提供撤下入口。参与者是否会回访、照片整理是否耗时，均由试点验证。 |

## 竞品与替代工具

| 产品或方案 | 已公开的能力 | 本项目要验证的切入点 |
| --- | --- | --- |
| Global Game Jam | 品牌活动网络、本地站点、报名、作品发布和主办指南。地方站可使用自己的报名渠道。 [GGJ 举办指南](https://globalgamejam.org/running-jam) · [GGJ 政策](https://globalgamejam.org/policies) | 为独立社群自助办 Jam，也可试着承接 GGJ 等赛事的地方活动信息和正式平台入口。先验证双系统之间会不会增加主办方工作量。 |
| CiGA / GmHub | 国内最贴近的参照之一，具备线上总站、线下报名和审核、主题发布、直播及作品展示。 [CiGA Game Jam 2026](https://www.gmhub.com/jams/cgj2026) · [CiGA 报名公告](https://www.ciga.me/blog/48-2024-ciga-game-jam) | 面向自有社群，验证微信访问、本地指引及赛后照片是否足以让主办方切换工具。公开资料尚不足以确认 GmHub 面向小型独立主办方的自助发布门槛。 |
| 机核 BOOOM / TapTap 聚光灯 | 品牌 Jam、组队入口、作品提交及活动后的试玩、评选或展出。 [2026 春季 BOOOMJam](https://www.gcores.com/articles/212429) · [2026 TapTap 聚光灯答疑](https://www.taptap.cn/moment/851888213915075734?group_id=792849) | 专注主办方现有社群的活动运营，参考创作阶段信息和参赛状态的呈现。 |
| itch.io / Devpost | 自助建 Jam 或黑客松，覆盖提交、作品展示或评审。itch.io 已有比赛邮件和社区版块。 [itch.io Jam 主办指南](https://itch.io/docs/creators/game-jams) · [Devpost 活动说明](https://help.devpost.com/article/307-how-hackathons-on-devpost-work) | 让主办方保留成熟的提交与评选系统，活动页负责微信传播、现场指引及回顾。 |
| 活动行 / 报名管家 | 通用活动发布、报名、名单审核或签到，已有微信小程序入口。报名管家支持面向社群的群分享和模板。 [活动行签到说明](https://media.huodongxing.com/2026/03/04/%E7%AD%BE%E5%88%B0%E9%AA%8C%E7%A5%A8%E6%8C%87%E5%BC%95/) · [报名管家社群活动方案](https://www.bmguanjia.com/scene/community) | 用可复用的 Jam 赛程、主题揭晓和提交时间、活动结束后的作品与照片呈现，检验专用工具能否减少重复配置及群答疑。 |

## 首版范围

1. **账户和权限**。微信登录、昵称和「我的活动」，活动详情可先浏览。组织者管理自己的活动、报名名单与回顾。参加者查看自己的报名状态。志愿者如需协助签到，可授予该场活动的名单权限。
2. **发起和邀请**。主办方从 Jam 模板创建草稿，设置线下或线上形式、报名截止时间、名额、主办方联络方式、规则和日程，发布后通过微信卡片邀请。支持取消活动并显示变更时间。模板覆盖签到、主题揭晓、组队、提交和展示。
3. **报名与活动指引**。参加者报名、取消并查看确认状态。主办方审核、导出名单和登记到场。活动页展示地图地址、入口说明、线上参与方式、当日时间表、置顶变更及作品提交材料。订阅提醒由用户主动授权；以原活动页为准，主办方可在群里转发更新。 [腾讯云小程序订阅消息说明](https://cloud.tencent.com/document/product/1301/103770)
4. **回顾**。主办方发布回顾、组织者上传的照片、作品链接和下一场活动信息。发布页支持照片可见范围和下架。试点优先验证小程序能否在真机打开或复制常用外链，以及被限制时的引导。

后续按采用证据排序：候补自动递补、技能标签和组队招募、二维码签到、跨站点管理与复办模板。首轮试点用现有工具处理聊天、票务支付、作品包托管、投票评委和直播。主题定时公开只有在能验证服务端发布前隔离时才启用。照片和报名资料分开授权，报名默认只采集该场活动需要的信息。

## 验证计划

访谈 6–8 位组织者和 10–12 位参加者，其中至少一半参加者为新手。请主办方展示上一次活动实际使用的群公告、报名表、临时变更和赛后发布记录，并按阶段记录维护入口数、重复咨询量、名单处理时间和回顾发布时间。选 2–3 场国内首批活动试点，用同一组织者可比的上一场活动作参照。样本较小，优先看每场的原始分母和具体失败原因。

| 假设 | 试点记录方式 | 初步判断标准 |
| --- | --- | --- |
| 活动页能减少重复沟通 | 主办方记录报名状态、地址和赛程类重复问题，同上一场按每 100 名报名者比较 | 至少两场下降 30% |
| 微信入口降低报名摩擦 | 统计开始填写和完成报名的人数、退出原因，以及参加者能否找到自己的确认状态 | 报名开始后的完成率达到 75%，可用性任务中 8/10 人能独立找到状态和入场信息 |
| 主办方能用一个页面完成赛后回顾 | 记录活动结束至发布的时间、主办方操作耗时以及已确认报名者 7 日内回访 | 至少两场在结束后 72 小时内发布，已确认报名者 7 日内回访率达到 25% |
| 主办方愿意继续使用 | 记录下一场活动是否继续分享活动页，或是否直接用同一工具发布下一场 | 至少两位试点主办方开始准备下一场活动 |

表中数值是试点门槛。首批试点可以用来决定主要投入报名协调、现场信息还是赛后回顾，后续再评估市场规模和收费需求。
