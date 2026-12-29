# 机器人事实覆盖对照表

日期：2026-12-29

对照：`docs/superpowers/specs/2026-12-28-bot-phase2-prep.md` 第 4 节。
本阶段不补采集，不改打法。

类别只使用这五种：已对齐；已采集、当前动作未用；事实层有、决策不该用；真人能看见、事实层还没有；真人本来就看不见。

| 字段 | 类别 | 说明 |
| --- | --- | --- |
| 操作：天数 | 已对齐 | `facts.resources.day`。操作区天数来自对局时钟。 |
| 操作：自己的钱、粮、兵、荣誉 | 已对齐 | `facts.resources.self.resources`。 |
| 操作：每日总产出钱、粮 | 已对齐 | `facts.resources.self.totalDaily`。 |
| 操作：城池上限，还有收益的城 / 衰减后最多座数 | 已采集、当前动作未用 | 自己的城带 `incomeMultiplier` 和 `daily`。上限还要用房间衰减规则和地图城数，决策目前不算这个比值。 |
| 自己城：城名、主城或分城 | 已对齐 | `facts.resources.self.cities[]` 的 `name`、`isMain`。 |
| 自己城：城防等级和耐久 | 已对齐 | `facts.resources.self.cities[].defense`。 |
| 自己城：本城钱、粮 | 已对齐 | `facts.resources.self.cities[].resources`。 |
| 自己城：本城每日钱、粮 | 已采集、当前动作未用 | `facts.resources.self.cities[].daily`。屯田目前看建筑位和花费，不读本城日产。 |
| 自己城：本城步兵、弓兵、骑兵 | 已对齐 | `facts.resources.self.cities[].resources`。决策查询按城汇总这三种兵。 |
| 自己城：各兵种粮耗 | 已采集、当前动作未用 | 城上有 `daily.foodUpkeep` / `foodByType`。保命目前用总兵和 `troopFoodPerDay` 算可撑天数。 |
| 别人城和中立城：城名、城主、城防 | 已对齐 | 地图有城名和城主。城防在 `players[].cities[].defense` 与 `neutralCities[].defense`。 |
| 别人城池的钱、粮、三种兵 | 事实层有、决策不该用 | 真人界面用 CSS 藏起非己方城的库存和兵力。`visibleResourceFacts` 仍把这些抄进 `players[].cities`。`botQueries.neighbors` 不带守军。 |
| 中立城守军和兵种 | 事实层有、决策不该用 | 真人看不见中立城卡片上的钱粮兵。`neutralCitiesPayload` 仍带 `troops` 和三种兵。出征只按试探记录。 |
| 别人的总钱、粮、兵 | 事实层有、决策不该用 | 操作区只显示自己的总数。广播仍带 `players[].resources`。结算卡片会显示各人的钱、粮、兵。 |
| 别人的总荣誉 | 事实层有、决策不该用 | 操作区只显示自己的荣誉。结算卡片会显示各人荣誉。决策目前用别人荣誉判断领先者。本阶段不改领先者判断。 |
| 城池面板：已建成建筑名单 | 已对齐 | `facts.resources.self.buildings.completed`。查询按城统计已建成营。 |
| 城池面板：在建建筑 | 已对齐 | `facts.resources.self.buildings.pending`。 |
| 城池面板：城防、内城、外城建造入口 | 已采集、当前动作未用 | 自己城的 `defense` 和建筑名单已在事实里。第一阶段不升级城防。 |
| 城池面板：招兵进度和兵种 | 已对齐 | 自己城的 `recruit`、`recruits`。 |
| 城池面板：迁都 | 已采集、当前动作未用 | `facts.resources.self.capitalMove`。 |
| 城池面板：弃城 | 已采集、当前动作未用 | 指令表有弃城，第一阶段动作不用。事实能从自己的城列表判断还有哪些城。 |
| 城池面板：官员 | 已采集、当前动作未用 | 计谋状态在 `facts.schemes`。第一阶段不任官。 |
| 城池面板：运输运出、运入、冷却 | 已采集、当前动作未用 | `facts.transports`，自己城有 `transportCooldownUntilMs`。 |
| 城池面板：是否建成幕府、可用计谋、阻断 | 已采集、当前动作未用 | `facts.schemes`。 |
| 攻打面板：目标城名 | 已对齐 | 地图城名，查询邻城带 `id`。 |
| 攻打面板：能否出征、驰援、助战、驻扎 | 已采集、当前动作未用 | 地图 `attackable` 给出征用。驰援、助战、驻扎第一阶段不用。 |
| 攻打面板：己方出兵来源 | 已对齐 | 自己城库存和自己的野外驻守行军。 |
| 攻打面板：附庸、内阁、非己方出兵来源 | 已采集、当前动作未用 | 事实能看到关系和部分行军。第一阶段只从自己的城和野外驻守出兵。 |
| 攻打面板：自己派出的行军 | 已对齐 | `facts.marches` 里 `isOwn` 的行军。 |
| 自己参加的交战里已经亮出的双方兵力和兵种 | 已对齐 | `facts.battles`。试探记录从自己的交战写入。 |
| 别人交战里的守军 | 事实层有、决策不该用 | 不得记成自己的目标情报。`syncBotProbes` 只认自己参加的交战。 |
| 势力面板：自己的主公、城池、关系 | 已对齐 | `facts.resources.self`、自己的城、`facts.diplomacy.relations`。 |
| 势力面板：内阁、附庸、外交、徽章 | 已采集、当前动作未用 | `facts.diplomacy`。第一阶段不结盟。 |
| 势力面板：领主、税率、征调、驰援、交易请求 | 已采集、当前动作未用 | `facts.diplomacy`、`facts.reliefs`、`facts.trades`。 |
| 进程：运输、建造、招兵、迁都 | 已采集、当前动作未用 | 运输任务、在建、招兵、迁都分别在 `transports`、`buildings.pending`、城上 `recruit`、`capitalMove`。建造和招兵进度决策会读。运输和迁都第一阶段不用，所以整行仍标未用。 |
| 通知：战事、资源、政务、预警 | 真人能看见、事实层还没有 | `collectBotFacts` 不收通知栏。 |
| 聊天区：房间、附庸、内阁、系统 | 真人能看见、事实层还没有 | 指令表能发言，事实不收聊天记录。 |
| 商店已购和氪金 | 已采集、当前动作未用 | `facts.resources.self.shopPurchased`、`premium`。只给自己看。 |
| 主公技能冷却 | 已采集、当前动作未用 | `facts.skills`。 |
| 隐身行军、看不见的伏兵、别人的疑兵 | 真人本来就看不见 | `collectBotFacts` 继续不收录。自己的疑兵数量在 `facts.resources.self.decoys`。 |
| 未试探、未侦察的目标城兵数和兵种 | 事实层有、决策不该用 | 决策层仍然不能用。覆盖测试锁住邻城查询不带这些字段。 |

后续缺口：通知和聊天还没进事实层。别人城池和中立城的隐藏库存仍留在事实层，决策查询继续不用。
