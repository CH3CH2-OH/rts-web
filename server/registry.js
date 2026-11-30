export function mergeWsHandlers(maps) {
  const out = {};
  for (const map of maps) {
    for (const [name, handler] of Object.entries(map || {})) {
      if (Object.prototype.hasOwnProperty.call(out, name)) {
        throw new Error(`duplicate ws handler: ${name}`);
      }
      out[name] = handler;
    }
  }
  return out;
}

export function mergeHttpClaims(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const claim of list || []) {
      const key = `${claim.method} ${claim.pathname}`;
      if (seen.has(key)) throw new Error(`duplicate http claim: ${key}`);
      seen.add(key);
      out.push(claim);
    }
  }
  return out;
}

export function dispatchMessage(handlers, client, msg, deps) {
  const p = deps.state.players.get(client.uid);
  if (!p) return;
  if (deps.operationBlocked(p, msg.t)) {
    deps.send(p.ws, { t: 'toast', text: '你已被剥夺附庸身份，本局无法进行这项操作' });
    return;
  }
  const handler = handlers[msg.t];
  if (!handler) {
    deps.send(p.ws, { t: 'toast', text: `未知消息类型：${msg.t}` });
    return;
  }
  return handler(p, msg);
}
