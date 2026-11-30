# room-35 两个问题的修复说明

对应排查记录：`room-35零兵残留部队-Bug排查记录.docx`（2026-11-13，只读排查）
修复日期：2026-11-14
范围：仅按排查记录第 3、6、8 章指出的原因和修复方向落地，不改动玩法数值与配置。

---

## 1 零兵部队残留（记录第 1–7 章）

### 根因
粮耗结算 `applyTroopGroupShares` 只把野外部队的 `march.troops` 置 0、不删除记录；快照恢复原样载入；客户端全量接收并按状态绘制。三者叠加导致「士兵贴图仍在、提示兵力 0」的驻军长期挂在地图上。

### 改动
| 文件 | 位置 | 改动 |
| --- | --- | --- |
| `server/index.js` | 新增 `activeBattleMarchIds()`、`pruneEmptyMarches()`（`playerMarchTroops` 之后） | 新增统一的零兵部队清扫函数；清扫时跳过正在交战（`state.battles` 里攻方 / 守方 / 双方援军）的部队，它们的 0 兵由 `finishBattle` / `beginReturn` 处理，避免误删正在结算的交战方 |
| `server/index.js` | `applyTroopGroupShares` | 分兵结束后调用清扫，裁到 0 的野外部队立即移出 `state.marches` |
| `server/index.js` | `restoreRoundSnapshotFromDisk` | `marches`、`battles` 恢复完成后清扫一次，旧快照里的残留记录不再被重新画到地图上 |
| `server/index.js` | `tickMarchEngine`（1 秒主循环，第 4 步） | 每秒兜底清扫，命中即删除并触发 `broadcastMarchState()`，线上进程无需重启即可逐步清掉残留 |
| `client/js/modules/march.js` | 新增 `liveMarches()`；`march-state`、`game-start` 两个入口 | 客户端只接收 `troops > 0` 的部队，作为服务端清扫之外的兜底 |
| `client/js/modules/view.js` | `drawMarchLayer`、`marchHoverAtPointer`、`marchMarkerAtPointer` | 绘制、悬浮命中、追击命中都跳过 `troops <= 0`，不会再画出/选中零兵部队 |
| `client/js/modules/troopPanel.js` | 新增 `liveRows()`；`replaceRows`、`marches` 消息 | 侧边部队面板同样过滤零兵记录 |

### 效果
- 粮草不足裁兵后，被裁光的野外部队当帧就从出征队列消失，不再变成静止驻军留在图上；
- 服务端重启时清掉历史残留；
- 即使服务端还是旧逻辑，客户端刷新后也不会再显示零兵部队。

---

## 2 劫掠（raid）兵力口径（记录第 8 章）

### 根因
`resolveVassalChoice` 的 `raid` 分支用资源视图 `defenderRes.troops` 取数，该 getter 含野外行军 / 驻军兵；而清零只清城池库存。结果：守方野外兵既留在守方地图上、又被加进攻方城池库存，全局兵力虚增；守方野外部队返程后还会二次回流。攻方入库时同样用 `attackerRes.troops + 战利品` 赋值，会把攻方自己的野外兵重复塞进城池库存。

### 改动（`server/index.js` · `resolveVassalChoice` 的 `raid` 分支）
- 守方取数改为城池库存口径：`playerCityStockTotal()`（钱、粮）+ `cityTroopsOfPlayer()`（兵），与城防守军 `cityTroopsOfPlayer`、剥夺流程 `storedCityStockTotal` 一致；
- 守方清零改用 `zeroPlayerStockResources()`，只清城池库存、不动 `march.troops`；
- 攻方入库改为逐项直接记账：`applyCityStockDelta(money/food)` + `addTroopsToPlayer(troops)`，不再走「总账 getter + 赋值」；
- 系统频道与守方 toast 文案改为「夺取 / 清零城中钱粮兵」，明确野外部队不参与劫掠（避免提示与实际不符）。

### 同类口径问题（记录 8.6 顺带修复）
| 位置 | 原问题 | 修复 |
| --- | --- | --- |
| `server/index.js` · 计谋 `incite`（策反） | 用 `targetRes.troops`（含野外兵）校验可用兵，再用 setter 只扣城池库存 → 目标有野外兵时扣减偏移，可能少扣或虚增 | 可用兵改为 `cityTroopsOfPlayer()`；扣减改为 `applyCityStockDelta(uid,'troops',-amount)` |
| `server/index.js` · `claimSchemeResult` | `res.troops = res.troops + 奖励` 会把领取者自己的野外兵重复塞进城池库存（策反所得必经此路径） | 兵力奖励改走 `addTroopsToPlayer()`，钱粮仍按原逻辑 |

> 钱、粮三项口径本来就只来自城池库存，本次未改动，核对结论与排查记录 8.4 一致。

### 分封领地（`enfeoffLandlessPlayer`）——同类口径 + 落账顺序缺陷
排查记录未列入的同类问题（原「剩余风险」），本次按同一口径一并处理：

| 原问题 | 修复 |
| --- | --- |
| 校验上限用资源视图 `lordRes.money/food/troops`（troops 含野外兵），划转又用 setter（只动库存）→ 宗主带野外部队时上限虚高、实际扣减与填写值不符 | 校验改为城池库存口径（`playerCityStockTotal` / `cityTroopsOfPlayer`），划转改为 `applyCityStockDelta` 逐项扣减 |
| 划转写在 `unbindCityFromPlayer` / `bindCityToPlayer` **之前**，而被分封者当时没有城池，`setPlayerCityStockTotal` 找不到可落账的城、直接返回 0 → 留给新城钱粮兵被静默丢弃 | 划转移到 `bindCityToPlayer` 之后，直接加到这座分封城的库存 |
| 客户端「留下兵」上限取 `myResources.troops`（含野外兵），与服务端校验不一致，容易被拒 | `client/js/modules/chat.js` 新增 `ownCityStockTotal()`，按各城库存合计取上限，文案标注「野外部队不计」 |

---

## 3 文档同步
`README.md` 四处行为描述已改为修复后的口径：
- 「每兵每日粮耗」段：补充「野外部队被裁到 0 兵时直接从出征队列移除」；
- 「占领与多城池 / 战后处理」段：劫掠改为夺取守方各城库存钱粮兵，野外部队不参与；
- WebSocket `vassal-choice` 协议表：同步劫掠口径说明；
- 「发起附庸 / 分封领地 / 群组邀请」段：分封的「留下钱粮兵」上限与划转改为城池库存口径，并说明资产落在分封城。

---

## 4 验证

### 4.1 语法
`node --check` 通过：`server/index.js`、`client/js/modules/march.js`、`view.js`、`troopPanel.js`、`chat.js`（Node v22.23.2）。

### 4.2 运行验证（在 `server/data-debug` 的**副本**上跑，未触碰 `server/data` 正式数据）
| 场景 | 做法 | 结果 |
| --- | --- | --- |
| 快照恢复清扫 | 往副本快照注入两支 0 兵驻军：一支闲置、一支挂在 `battles` 里 | 启动日志 `[部队] 清扫兵力为 0 的残留部队 1 支（快照恢复）`；闲置那支被删，交战中那支按设计保留给战斗结算 |
| 粮耗裁兵 | 注入 50 兵驻军 + 该城粮 0，正常跑每日结算 | `[兵粮] 第 1819 天裁兵：… 51→1（-50）`，随后 `[部队] 清扫…1 支（粮耗裁兵）` |
| 主循环兜底 | 用临时副本屏蔽「快照恢复」清扫，保留 0 兵驻军启动 | 6 秒内出现 `[部队] 清扫…1 支（主循环）`，说明运行中的进程无需重启即可清理 |
| 分封领地（真实 WebSocket 会话） | 副本房间构造 3 城宗主（各城兵 10 / 20 / 0，野外驻军 20）与无城玩家，登录后发 `enfeoff`：城＝铁壁城，钱 500 / 粮 500 / 兵 25 | 服务端回 `已将「铁壁城」分封给…，留下 钱 500 / 粮 500 / 兵 25`；快照核账：宗主城中钱 500、兵 0 + 野外兵 20；被分封者在该城 `{钱 500, 粮 1500, 兵 30}`；双方总兵 20 + 30 = 50，与分封前（30 城兵 + 20 野外兵）一致，无虚增、无丢失 |
| 分封校验 | 同一场景先把该副城粮草清零，让每日粮耗把它 20 兵裁到 0，再发同样请求 | 服务端按城池库存拒绝：`留在城里的兵不能超过你城中现有的数量`（旧逻辑会按含野外兵的 50 放行） |
| 劫掠 / 策反 | 无客户端对战环境，未做端到端演练 | 按代码路径复核：取数只含城池库存、扣减只动城池库存、攻方入库走 `addTroopsToPlayer`，与 `cityTroopsOfPlayer` / `storedCityStockTotal` 同口径 |

验证用的临时目录（`…\Temp\rts-verify`、`…\Temp\rts-enfeoff`，含数据副本、注入脚本、WS 客户端与启动日志）和临时服务端副本均已清理/删除，项目内未留下测试文件。

---

## 5 上线注意与剩余风险

1. **生效方式**：服务端重启后，所有房间的旧残留会在恢复阶段清掉；不重启的线上进程也会在 1 秒主循环内清掉（日志带「主循环」字样）。客户端需要刷新页面才会加载新的过滤逻辑与分封上限口径。
2. **现有对局数据**：本次没有直接改写 `server/data/rts.db` 里的 `roundSnapshot:room-35`，残留记录由上面的运行时清扫处理；这是有意为之，避免在服务运行中直接改库。
3. **同类口径已全部处理**：劫掠、策反、计谋奖励领取、分封四处的「含野外兵 getter + 只动库存 setter」写法均已改为城池库存口径；通读 `server/index.js` 现有 `troops` 赋值点后，未再发现同型读写不对称（钱粮相关逻辑本就只来自城池库存）。
4. **回滚**：本次改动集中在 `server/index.js` 的 5 个函数、客户端 4 个模块 + README 描述，按函数级恢复即可；无数据结构 / 快照字段变更，旧快照与新快照互相兼容。
