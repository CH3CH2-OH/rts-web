# 服务端按功能拆文件

日期：2026-11-20

## 目标

把 `server/index.js` 里的玩法、账号、后台和房间逻辑按功能拆到独立文件。一次改动完成。WebSocket 消息名、HTTP 路径、状态码、JSON 形状和对局规则保持不变。

模块之间仍共用现在这套房间上下文：`AsyncLocalStorage` 加 `state` 代理。函数体原样搬家。跨文件调用改为 `api.函数名()`。不把 380 多处 `state.xxx` 改成传参。

## 已有模块

这些文件保持现有导出，这次只被功能文件引用：

- `server/db/`
- `server/config-defaults.js`
- `server/hegemony.js`
- `server/attackTarget.js`
- `server/npc.js`（人物图鉴与纯计算，不是对局内人物操作）
- `server/vassalCapture.js`
- `server/seizeGarrison.js`
- `server/battleArrival.js`
- `server/production.js`

## 文件

`server/index.js` 只负责启动：读命令行参数，创建 HTTP 服务，按固定顺序尝试各功能的 HTTP 处理，合并 WebSocket 处理表，挂上 WebSocket，然后监听端口。静态文件和 `/api/health` 留在这里。只有本文件作为主模块运行时才 `listen`，测试可以 import 登记结果而不占用端口。

`server/runtime.js` 放基础设施：

- `createRoomState`、房间表、规则集表、房间草稿表、`fallbackState`
- `state` 代理、`AsyncLocalStorage`
- `inRoom`、`forEachRoom`、`currentRoom`、`currentRoomId`
- `send`、`broadcast`
- `sendJson`、`readJsonBody`
- 全局会话表 `sessions`
- `api` 登记表

房间配置、大厅广播、开局、库存、行军等功能函数留在对应功能文件里，在文件末尾登记到 `api`。当前房间规则 `cfg` 放在 `rooms.js`。地图的加载、规范化和存盘放在 `rooms.js`。建筑目录放在 `buildings.js`，商店配置放在 `shop.js`，人物目录的读写放在 `people.js`。后台路由通过 `api` 调用这些函数。

`server/features/` 下十四个文件：

| 文件 | 职责 |
| --- | --- |
| `accounts.js` | 登录、注册、凭证、账号资料 |
| `admin.js` | `/api/admin/*` 整棵后台路由，含其内部路径判断 |
| `rooms.js` | 大厅、自建房、规则、准备、开局、倒计时、连接与断线 |
| `chat.js` | 公共聊天、私聊、群组 |
| `cities.js` | 城池分配、迁都、弃城、城防、招兵 |
| `buildings.js` | 建造、取消建造、拆除 |
| `resources.js` | 每城库存、日产出、对局天数 |
| `people.js` | 抽卡、亲属、俘虏、赎金、性别 |
| `factions.js` | 附属、分封、霸业，以及被剥夺附庸身份后的操作限制 |
| `marches.js` | 出征、增援、追击、改道、驻扎、战斗结算 |
| `trade.js` | 玩家交易 |
| `shop.js` | 商店购买、充值、商店定时刷新 |
| `schemes.js` | 幕府计谋 |
| `transport.js` | 资源运输与运输任务 |

功能文件只引用 `runtime.js`、`db/`、`config-defaults.js`、上面的纯计算模块、Node 内置模块，以及现有代码已经引用的 `client/js/decor.js`。功能文件之间不 `import`。

## 登记

每个功能文件导出：

- `wsHandlers`：键是 `msg.t`，值是 `(p, msg) => ...`
- `handleHttp(req, res, url)`：处理了返回 `true`，未处理返回 `false`

文件末尾执行 `Object.assign(api, { 本文件要给其他功能调用的函数 })`。文件顶层只定义函数和登记，不在 import 阶段调用其他功能。

`index.js` 在全部功能 import 完成、`api` 登记完成之后，才执行现在文件底部的读档和监听。

HTTP 尝试顺序：账号、房间、后台，然后是 `/api/health` 和静态文件。

WebSocket 分发顺序：

1. 取出玩家；没有玩家则返回。
2. 调用 `api.operationBlocked(p, msg.t)`。为真时回复原来的 toast：`你已被剥夺附庸身份，本局无法进行这项操作`。禁止列表留在 `factions.js`。
3. 查合并后的处理表。没有处理函数时回复 `未知消息类型：…`。
4. 调用 `(p, msg)`。

连接建立、消息大小限制、每秒条数限制、JSON 解析和 `close` 留在 `rooms.js`。连接处理调用 `api.findAccount`。整条连接仍用 `roomContext.run` 进入该房间。`close` 仍先 `inRoom` 再解散、补位、取消倒计时和保存快照。

同一 `msg.t` 被两个功能登记，或同一个「HTTP 方法 + 路径」被两个功能登记时，在 `listen` 之前抛错并退出。`/api/admin` 只由 `admin.js` 认领前缀，后台内部路径不参与这次重复检查。账号与房间登记的是完整路径。

## 消息归属

`rooms.js`：`name`、`color`、`ready`、`start-room`、`kick-player`、`leave-round`、`stop`、`round-return`、`ping`。

`buildings.js`：`build`、`cancel-build`、`demolish-building`。

`schemes.js`：`scheme-block`、`scheme-intel`、`scheme-steal`、`scheme-incite`、`scheme-fire`、`scheme-claim`。

`factions.js`：`hegemony-choice`、`enfeoff`、`vassal-request`、`vassal-response`、`vassal-choice`、`vassal-notice-close`、`vassal-refresh`、`vassal-tax`、`vassal-cabinet`、`vassal-cabinet-clear`、`vassal-gift-city`、`vassal-deprive`、`vassal-rebel`、`raise-rebel-price`、`vassal-mobilize`、`vassal-order-reply`。

`marches.js`：`attack`、`march-to`、`recall-march`、`station-march`、`retarget-march`、`retarget-cell`、`reinforce-march`、`chase`。

`transport.js`：`transport-resource`、`transport-task-create`、`transport-task-pause`、`transport-task-resume`、`transport-task-cancel`。

`cities.js`：`abandon-city`、`city-defense-upgrade`、`city-defense-repair`、`move-capital`、`recruit-troops`、`cancel-recruit`。招兵的消息和处理函数放在城池。每城钱粮兵的增减函数放在 `resources.js`，城池通过 `api` 调用。

`trade.js`：`trade-create`、`trade-captives`、`trade-accept`、`trade-reject`、`trade-ignore`、`trade-counter`。

`chat.js`：`chat`、`pm`、`group-create`、`group-invite`、`group-join`、`group-leave`、`group-dissolve`、`gchat`。

`shop.js`：`recharge`、`buy`。

`people.js`：`gender-set`、`kinship-propose`、`kinship-reject`、`kinship-accept`、`npc-draw`、`npc-abandon`、`npc-acquire`、`npc-marry`、`npc-divorce`、`npc-breed`、`npc-captive-execute`、`npc-captive-notify`、`npc-captive-marry`、`npc-captive-station`、`npc-captive-recall`、`npc-captive-breed`、`npc-station`、`npc-city-dismiss`、`npc-recall`、`npc-ransom-offer`、`npc-captive-notice-close`、`npc-ransom-reply`、`npc-release`、`npc-child-abandon`、`npc-child-raise`。

## HTTP 归属

`accounts.js`：`/api/login`、`/api/register`、`/api/account`。

`rooms.js`：`/api/rooms`、`/api/player-room-options`、`/api/player-rooms`、`/api/leave-round`、`/api/reconnect`。

`admin.js`：`/api/admin` 前缀下的现有路径，包括登录、管理员、配置、规则集、房间草稿、房间、解散、踢人、订单、商店、建筑、地图、人物目录。

`index.js`：`/api/health`，以及 `client/` 静态文件。

## 出错

不新增统一的异常捕获。

- 消息过大、操作过快、JSON 无法解析：仍由 `rooms.js` 回复 `消息过大`、`操作过快，请稍候`、`消息格式错误`。
- 没有 `t` 字段的消息仍然丢弃。
- WebSocket `error` 仍然只打警告日志。
- 处理函数里现有的 `try/catch` 随函数搬家。
- HTTP 请求体过大仍是 `too-large`，JSON 不合法仍是 `bad-json`，状态码和 JSON 保持原样。
- `handleHttp` 抛出的错误继续冒到 Node 的请求回调。
- 调用尚未登记的 `api` 函数仍是 `TypeError`，不用空函数代替。

## 测试

现有纯计算测试不改导出，搬家后仍通过：

- `server/hegemony.test.js`
- `server/attackTarget.test.js`
- `server/npc.test.js`
- `server/vassalCapture.test.js`
- `server/seizeGarrison.test.js`
- `server/battleArrival.test.js`
- `server/production.test.js`

新增 `server/features.test.js`，import 登记结果并断言：

- 「消息归属」列出的每个消息名恰好有一个处理函数。
- `/api/login`、`/api/register`、`/api/account`、`/api/rooms`、`/api/player-room-options`、`/api/player-rooms`、`/api/leave-round`、`/api/reconnect`、`/api/health`、`/api/admin` 仍有归属。
- `index.js` 导出合并处理表的函数。测试另传一份含重复消息名的表，确认它抛错。这个断言不启动监听。

用 `node --test server/*.test.js` 运行。这次不新增行军结算、附属或抽卡的集成测试。

## 不做

- 不改客户端协议。
- 不把功能之间的调用改成窄接口；那是另一档重构。
- 不拆后台内部的每一条管理路径到单独文件。
- 不改数据库表结构。
