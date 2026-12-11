export function watchButtonVisible(saved) {
  return saved === true;
}

export function rememberSave(library, record, options) {
  if (!options || options.quota === false) {
    return { ok: false, error: '本机空间不够，回放没保存' };
  }
  library.push(record);
  return { ok: true };
}

export function listSaved(library) {
  return [...library].sort((a, b) => (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0));
}
