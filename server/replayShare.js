export const REPLAY_SHARE_MAX_BYTES = 32 * 1024 * 1024;
export const REPLAY_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function codeFrom(random) {
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    const index = Math.min(ALPHABET.length - 1, Math.floor(random() * ALPHABET.length));
    code += ALPHABET[index];
  }
  return code;
}

export function createShareStore(options) {
  const now = options.now || (() => Date.now());
  const ttlMs = options.ttlMs || REPLAY_SHARE_TTL_MS;
  const random = options.random || Math.random;
  const records = new Map();
  const pathOf = (code) => `${options.dir}/${code}.json`;
  const expiresPath = (code) => `${options.dir}/${code}.expires`;

  function sweep() {
    const at = now();
    for (const [code, row] of [...records]) {
      if (row.expiresAt <= at) {
        options.unlink(pathOf(code));
        options.unlink(expiresPath(code));
        records.delete(code);
      }
    }
  }

  function load() {
    const prefix = `${options.dir}/`;
    for (const name of options.readdir()) {
      if (!String(name).endsWith('.expires')) continue;
      const code = String(name).startsWith(prefix)
        ? String(name).slice(prefix.length, -'.expires'.length)
        : String(name).slice(0, -'.expires'.length);
      const raw = options.readFile(name);
      const expiresAt = Number(Buffer.isBuffer(raw) ? raw.toString() : raw);
      if (expiresAt > now() && options.readFile(pathOf(code))) records.set(code, { expiresAt });
      else {
        options.unlink(pathOf(code));
        options.unlink(name);
      }
    }
  }

  load();
  return {
    sweep,
    save(body) {
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
      if (bytes.length > REPLAY_SHARE_MAX_BYTES) {
        return { ok: false, error: '文件太大，分享失败' };
      }
      sweep();
      let code = codeFrom(random);
      while (records.has(code)) code = codeFrom(random);
      const expiresAt = now() + ttlMs;
      options.writeFile(pathOf(code), bytes);
      options.writeFile(expiresPath(code), Buffer.from(String(expiresAt)));
      records.set(code, { expiresAt });
      return { ok: true, code, expiresAt };
    },
    read(code) {
      sweep();
      const key = String(code || '').toUpperCase();
      const row = records.get(key);
      if (!row) return { ok: false, error: '回放不存在或已超过 1 天' };
      const body = options.readFile(pathOf(key));
      if (!body) return { ok: false, error: '回放不存在或已超过 1 天' };
      return { ok: true, body };
    },
  };
}
