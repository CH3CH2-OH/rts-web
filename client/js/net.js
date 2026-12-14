/**
 * 与服务端的 WebSocket 连接（客户端唯一与后端打交道的出口）。
 * 只负责连接、重连、收发 JSON、测延迟，不含任何玩法逻辑。
 *
 * 账号：token 由登录页（/login）向服务端换取后存进 localStorage，
 * 连接时带上；没有 token 就不能连，也不能自己伪造。
 */

import { readStoredToken, readUrlAuth, rememberToken, uidFromPlayerId, writeHallQuery } from './accountUrl.js';

function loadToken() {
  return readUrlAuth().token || readStoredToken();
}

export class Net {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.queue = [];
    this.latency = 0;
    this.connected = false;
    this.manualClose = false;
    this.replaced = false;
    this.kicked = false;
    this.roomFull = false;
    this.authFailed = false;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.token = loadToken();
    // 房间只在本次会话内记住：进不进房间由玩家明确选择（登录后是否重连由服务端判定）。
    this.roomId = '';
    this.roomGone = false;
  }

  /** 选房/换房：设置要进的房间（空字符串表示还没选房） */
  setRoom(roomId) {
    this.roomId = String(roomId || '');
    // 用户明确选择新房间时才解除主动离线；leaveRoom 后旧连接的重连回调不得自动回房。
    if (this.roomId) this.manualClose = false;
  }

  static get url() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.listeners.get(type).delete(fn);
  }

  emit(type, payload) {
    for (const fn of this.listeners.get(type) || []) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[net] ${type} 处理失败`, err);
      }
    }
  }

  connect() {
    if (this.manualClose) return;
    if (this.replaced || this.kicked || this.authFailed || this.roomFull || this.roomGone) return;
    if (!this.token) {
      this.authFailed = true;
      this.emit('authfail', { reason: 'missing-token' });
      return;
    }
    // 游戏大厅没有房间，也要连上，公共频道才能发出去。
    const hall = !this.roomId;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) {
      if (hall ? this.ws.__hall : this.ws.__roomId === this.roomId) return;
    }
    this.manualClose = false;
    const previous = this.ws;
    const socket = new WebSocket(
      hall
        ? `${Net.url}?token=${encodeURIComponent(this.token)}&hall=1`
        : `${Net.url}?token=${encodeURIComponent(this.token)}&room=${encodeURIComponent(this.roomId)}`,
    );
    socket.__hall = hall;
    socket.__roomId = hall ? '' : this.roomId;
    this.ws = socket;
    if (previous && previous !== socket) {
      try { previous.close(); } catch { /* 旧连接正在关掉 */ }
    }

    socket.addEventListener('open', () => {
      this.connected = true;
      this.emit('open');
      for (const msg of this.queue.splice(0)) this.send(msg);
      this.startPing();
    });

    socket.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.t === 'pong' && typeof msg.at === 'number') {
        this.latency = Math.round(performance.now() - msg.at);
        this.emit('latency', this.latency);
      }
      // 顶号后服务端会换发新凭证：只更新这个标签页的地址，不盖掉其他标签页的账号
      if (msg.t === 'login' && typeof msg.token === 'string' && msg.token.length >= 16) {
        const previous = this.token;
        this.token = msg.token;
        rememberToken(msg.token, previous);
        writeHallQuery(msg.uid != null ? msg.uid : uidFromPlayerId(msg.id), msg.token);
      }
      this.emit(msg.t, msg);
    });

    socket.addEventListener('close', (event) => {
      // 换房间时旧连接被顶掉，不能把当前这次进入当成凭证失效退回登录页
      if (this.ws !== socket) return;
      this.connected = false;
      this.stopPing();

      // 4001：账号在别处登录，本窗口被顶掉，不再自动重连，避免来回抢
      if (event && event.code === 4001) {
        this.replaced = true;
        this.emit('replaced');
        return;
      }

      // 4002：房间已满，停止重连
      if (event && event.code === 4002) {
        this.roomFull = true;
        this.emit('roomfull');
        return;
      }

      // 4003：被管理员或房主移出房间，停止自动重连，避免被踢后又立刻挤回来
      if (event && event.code === 4003) {
        this.kicked = true;
        this.emit('kicked', { reason: (event && event.reason) || 'kicked' });
        return;
      }

      // 4004：房间不存在或已被删除，回大厅重新选房
      if (event && event.code === 4004) {
        if (socket.__hall) return;
        this.roomGone = true;
        const reason = (event && event.reason) || 'no-room';
        // 匹配房取消时，hall-return 已经把真实原因带回大厅，不再当成管理员删房
        if (reason === 'match-cancelled' || reason === 'idle-ended') return;
        this.emit('roomgone', { reason });
        return;
      }

      // 4005：对局已开始，非本局玩家禁止中途进入
      if (event && event.code === 4005) {
        this.emit('roomlocked', {
          text: '本局已经开始，只有原局内玩家可以重连；请等待本局结束或选择其他房间',
        });
        return;
      }

      // 4006：玩家已在本局中途退出，禁止再次进入
      if (event && event.code === 4006) {
        this.emit('roomlocked', {
          text: '你已在本局中途退出，不能再次进入；请选择其他房间',
        });
        return;
      }

      // 4000：token 缺失、作废或服务端不认，回登录页重新换取
      if (event && event.code === 4000) {
        this.authFailed = true;
        this.emit('authfail', { reason: (event && event.reason) || 'invalid-token' });
        return;
      }

      this.emit('close');
      if (!this.manualClose) this.scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      if (this.ws !== socket) return;
      this.emit('error');
    });
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1500);
  }

  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ t: 'ping', at: performance.now() });
    }, 2000);
  }

  stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(msg) {
    if (!this.ws || this.ws.readyState !== 1) {
      this.queue.push(msg);
      return;
    }
    this.ws.send(JSON.stringify(msg));
  }

  close() {
    this.manualClose = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
  }

  /**
   * 清掉本机保存的凭证。只清「当前这张」：如果已经被服务端换成了新凭证
   * （另一个窗口刚登录过），就不要误删别人的那张。
   */
  forgetToken() {
    try {
      if (localStorage.getItem('rts.account.token') === this.token) localStorage.removeItem('rts.account.token');
    } catch {
      /* ignore */
    }
    this.token = '';
  }

  /**
   * 被顶号之后手动重新连一次（用同一个 token 重新登录，会把对方顶掉）。
   * 会先清掉「被顶掉 / 认证失败」的封禁标记，再走正常 connect。
   */
  reopen() {
    this.manualClose = true;
    this.stopPing();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.connected = false;
    this.replaced = false;
    this.kicked = false;
    this.roomFull = false;
    this.authFailed = false;
    this.roomGone = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.manualClose = false;
    this.connect();
  }

  /** 主动离开当前房间，回到选房界面。房间连接不再重连，改接游戏大厅，公共频道还能发。 */
  leaveRoom() {
    this.manualClose = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopPing();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.connected = false;
    this.queue = [];
    this.kicked = false;
    this.roomFull = false;
    this.roomGone = false;
    this.replaced = false;
    this.authFailed = false;
    this.setRoom('');
    this.manualClose = false;
    this.connect();
  }
}

export const net = new Net();
