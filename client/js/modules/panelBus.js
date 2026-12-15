/**
 * 游戏区右侧覆盖面板的互斥开关：
 * 「城池 / 计谋 / 商店 / 建造 / 部队 / 附属」同一时间只显示一个。
 */

const listeners = new Set();

/** 某个面板打开时通知其它面板收起 */
export function notifyPanelOpen(source) {
  for (const fn of listeners) fn(source);
}

export function onPanelOpen(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let factionOpener = null;

/** 势力面板登记打开入口，避免人物页和聊天直接互相引用。 */
export function registerFactionOpener(fn) {
  factionOpener = typeof fn === 'function' ? fn : null;
}

/** 打开势力面板并切到 diplomacy / vassals / cabinet / self。传空字符串则关闭。 */
export function openFactionTab(tab) {
  if (factionOpener) factionOpener(tab || '');
}

const paintJobs = new Set();
let paintScheduled = false;

/** 同一帧里的多次资源推送只画一次。传入稳定的函数引用，重复登记会合并。 */
export function schedulePaint(fn) {
  paintJobs.add(fn);
  if (paintScheduled) return;
  paintScheduled = true;
  requestAnimationFrame(() => {
    paintScheduled = false;
    const jobs = [...paintJobs];
    paintJobs.clear();
    for (const job of jobs) {
      try {
        job();
      } catch (err) {
        console.error(err);
      }
    }
  });
}
