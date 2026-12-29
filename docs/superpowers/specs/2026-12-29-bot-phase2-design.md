# 机器人第二阶段：决策日志、离线回放、事实覆盖

日期：2026-12-29

## 目标

机器人每天思考后留下可复查的记录。同一份记录能在不起浏览器、不起本地服务的情况下重新跑决策。真人界面能看见的字段，和 `collectBotFacts`、决策查询逐项对照，写成覆盖表。这一阶段不加新动作，不改打法，招兵数量和总兵力不加新上限。

## 不在这次做

结盟、计谋、运输、任官。管理后台日志页。把日志写入数据库。从事实层删掉别人城池和中立城的钱粮兵。改试探、克制、留守或出征数量。改测试服务器和正式环境。样本局超过 150 天仍按现有规则强制终止，这件事不写进本阶段代码。

## 结构

日志、回放、覆盖分成三块，互不改决策结果。

- `server/botLog.js`：日志目录、文件名、追加一行、启动时删掉超过 7 天的文件。纯文件操作，不碰房间 `state`。
- `server/features/bots.js`：每天思考并派发之后，把这一拍写成一行。写日志失败只打控制台，对局继续。
- `server/botReplay.js`：读日志行，按现场思考顺序重算指令，但不派发。
- `server/botLogExport.js`：把一局日志打成按天可读的摘要。
- `docs/superpowers/specs/2026-12-29-bot-phase2-coverage.md`：事实覆盖对照表。

`server/index.js` 不新增玩法函数。`server/features/bots.js` 把 `pruneBotLogs` 挂到 `api`。启动清扫放进现有 `boot()`，通过 `api.pruneBotLogs()` 调用。日志目录跟 `DATA_DIR` 走，默认是 `server/data/bot-logs/`。`.gitignore` 已忽略该目录。

思考函数继续不碰 ws 和房间 `state`。派发仍只走 `issueBotCommand`。模块之间不互相 import。

## 决策日志

对局里只要有机器人思考，就写日志。没有机器人的对局不建文件。

一局一个文件。文件名：

`{房间id}-r{局数}-{开局时间}.jsonl`

开局时间用 `roundStartedAt`，格式 `YYYYMMDD-HHmmss`，按本地时区。房间 id 里不能做文件名的字符换成 `_`。本地服务重启后，同一房间、同一局数、同一开局时间继续写同一个文件。

文件是 JSONL，一行一个对象。文件还不存在时先写局头。之后每次思考一行。城破留守如果在思考前单独发出，另写一行 `seize`。思考没有发出指令时，仍写这一行，`issues` 为空数组。

局头字段：

- `t`：`match`
- `roomId`、`roomName`、`round`、`startedAt`
- `mapId`、`mapName`
- `bots`：每名机器人的 `uid`、`id`、`name`、`brain`

思考行字段：

- `t`：`think`
- `at`：写入时刻
- `day`、`uid`、`id`、`name`、`brain`
- `money`、`food`、`troops`、`honor`：自己的总库存
- `foodDays`
- `cities`：自己各城的 `id`、`isMain`、`money`、`food`、`infantry`、`archer`、`cavalry`、`troops`
- `probes`：思考前的试探记录
- `query`：本拍查询里决策用到的字段，至少包括 `neighbors`、`expandTarget`、`victoryTarget`、`followTarget`、`surviveReady`、`recruitReady`、`stockpileReady`、`garrisons`
- `maxActions`：本拍每日指令上限
- `issues`：本拍在每日上限之后、实际尝试派发的指令。每条有 `branch`、`command`、`args`、`ok`。被拒时带 `notes`
- `facts`、`map`、`mind`：思考前的事实、逻辑地图、心智。回放靠这三项和大脑快照
- `scheme` 或 `weights`：该机器人入座时抄下的方案或权重。同一机器人同一局里只在第一行思考写入全文，后续行写 `schemeRef` 或 `weightsRef` 为 `true`，回放时用该机器人最近一次全文

`seize` 行字段：`t`、`at`、`day`、`uid`、`id`、`name`、`command`（`vassal-choice`）、`args`、`ok`。被拒时带 `notes`。

`query.neighbors` 只保留 `id`、`x`、`y`、`level`、`ownerId`、`attackable`、`hops`、`neutral`。不写邻城守军和兵种。

事实层目前仍带着别人城池和中立城的钱粮兵。日志里的 `facts` 按当时 `collectBotFacts` 原样保存，方便回放对上现场。决策查询和 `issues` 仍不得用这些隐藏数字。覆盖表把这处记为「事实层有、决策不该用」。

写文件失败时，控制台打一行 `[机器人日志]` 和原因，不抛到对局循环。目录不存在时先创建。

本机保留 7 天。`boot()` 时删掉 `bot-logs` 里修改时间早于 7 天的文件。不进 git。

导出：

```
node server/botLogExport.js <日志文件>
```

按天打印每名机器人的库存、选中分支、指令、成功或被拒。不启本地服务。

## 离线回放

```
node server/botReplay.js <日志文件>
```

对每一行 `think`，按现场 `stepBotMind` 的同一顺序重算指令，但不派发：

1. 取出 `facts`、`map`、思考前 `mind`、自己的 id、大脑种类、`maxActions`。
2. 方案树用该行或该机器人此前写下的 `scheme` 调用 `runBotScheme`。权重决策用该行或该机器人此前写下的 `weights` 调用 `runBotWeights`。
3. 若查询处于保命，补上与现场相同的保命指令。已有同一 `command` 和 `args` 的不重复加入。
4. 若需要改招，补上与现场相同的取消招兵。已有同一 `command` 和 `args` 的不重复加入。
5. 按思考前心智里的当天已发指令数和 `maxActions` 做每日上限裁剪。
6. 把裁剪后的指令和日志里的 `issues` 比较 `command` 与 `args`。`ok` 是当时派发结果，回放不重新派发，也不比较 `ok`。

`seize` 行不回放决策，只保留在导出摘要里。

回放不启浏览器，不启本地服务，不读房间 `state`。

基线断言在回放测试里跑，不靠手工看输出：

- 出征目标必须是自己城池的邻城，且地图上存在。
- 缺粮到保命线时，不发 `recruit-troops`。
- 未知目标且当天试探下限仍是 3 时，第一次出征合计 3 兵，并优先步兵。
- 出征来源若是城池，派出数量不超过该城当时可出兵力；野外部队可以补足出征。
- 把事实里邻城和中立城的守军改成另一个数字后，未知目标的出征兵力和兵种不变。

断言失败时打印天数、机器人、分支、指令和参数。

回放测试用临时目录里的固定日志，不依赖正在打的样本局。

## 事实覆盖对照表

对照准备文档 `docs/superpowers/specs/2026-12-28-bot-phase2-prep.md` 第 4 节。每一项只归入一类：

- **已对齐**：真人能看见，事实层有，决策需要时查询也用得到。
- **已采集、当前动作未用**：真人能看见，事实层已有，第一阶段动作还不用。
- **事实层有、决策不该用**：服务端广播里有，但真人看不见，或看见了也不该当作出征依据。
- **真人能看见、事实层还没有**：列入第三阶段或后续缺口，本阶段不补采集。
- **真人本来就看不见**：隐身行军、看不见的伏兵、别人的疑兵，继续不进事实。

实现时把整表写入 `docs/superpowers/specs/2026-12-29-bot-phase2-coverage.md`。表里至少覆盖这些已知结论：

- 操作区的天数、自己的钱粮兵荣誉、每日钱粮：已对齐。
- 自己城池的钱粮和三种兵：已对齐。
- 别人城池和中立城的城名、城主、城防：已对齐。
- 别人城池的钱、粮、三种兵：事实层有、决策不该用。`visibleResourceFacts` 目前把这些库存抄进 `players[].cities`。`botQueries` 的邻城不带守军。
- 中立城守军和兵种：事实层有、决策不该用。`neutralCitiesPayload` 目前带 `troops` 和三种兵。
- 别人的总钱粮兵荣誉：事实层有。操作区只显示自己的总数。别人总数是否出现在其他真人界面，按当时界面判定后写入覆盖表。决策目前用别人荣誉判断领先者。本阶段不改领先者判断。
- 自己参与的交战里亮出的守军：已对齐，试探记录从这里来。
- 别人交战里的守军：不得记成自己的目标情报。
- 运输、计谋、官员、外交请求：事实层已有一部分，第一阶段动作还不用。标成已采集、当前动作未用。
- 隐身行军、伏兵、疑兵：按现有 `collectBotFacts` 口径，继续隐藏。

覆盖测试断言：事实里即使写了邻城守军，`botQueries` 的邻城仍然没有 `troops`、`infantry`、`archer`、`cavalry`。

## 测试

在 `server\` 下一条一条跑：

- `node --test botLog.test.js`：文件名、追加、7 天清扫、写失败不抛错。
- `node --test botReplay.test.js`：用固定日志回放，跑上面的基线断言。
- `node --test botFacts.test.js`：邻城查询不带隐藏守军。
- 现有 `botActions.test.js`、`botScheme.test.js`、`botWeights.test.js`、`botCommand.test.js`、`botOffline.test.js` 保持全绿。

测试用 `RTS_DATA_DIR` 指到临时目录，不写进正在用的 `server/data/bot-logs/`。

## 验收

- 本地服务打完一局有机器人的对局后，`server/data/bot-logs/` 里有对应 jsonl。打开后能按天看到每名机器人做了什么、当时查询是什么、指令成功还是被拒。
- `node server/botReplay.js <日志文件>` 能重跑该文件里的思考，裁剪后的指令与日志一致。
- 覆盖表写完，已知的隐藏库存缺口有记录。
- 机器人仍然只使用保命、屯田、招兵、扩张、攻坚、留守。
