/**
 * 势力、进程、通知：右键面板关闭。
 * 点地图关闭由画面模块在非地图操作时发出 rts:dismiss-info-panels。
 */

import { closeTaskPanel } from './playerPanel.js';
import { closeNoticePanel } from './notices.js';
import { closeVassalPanel } from './vassal.js';
import { refs } from './state.js';

function typingTarget(target) {
  return target instanceof Element
    && !!target.closest('input, textarea, select, [contenteditable="true"]');
}

function closeInfoPanels() {
  closeVassalPanel();
  closeTaskPanel();
  closeNoticePanel();
}

function bindPanelRightClick(panel) {
  if (!panel || panel.dataset.infoDismissBound === '1') return;
  panel.dataset.infoDismissBound = '1';
  panel.addEventListener('contextmenu', (event) => {
    if (typingTarget(event.target)) return;
    event.preventDefault();
    closeInfoPanels();
  });
}

export function initInfoPanelDismiss() {
  bindPanelRightClick(refs.vassalPanel);
  bindPanelRightClick(refs.taskPanel);
  bindPanelRightClick(refs.noticePanel);
  if (document.documentElement.dataset.infoPanelDismissBound === '1') return;
  document.documentElement.dataset.infoPanelDismissBound = '1';
  window.addEventListener('rts:dismiss-info-panels', closeInfoPanels);
}
