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
