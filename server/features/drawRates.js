/**
 * 抽卡概率。后台在 /api/admin/draw-rates 里改，对局和观星读这一份。
 */

import { loadDrawRates as dbLoadDrawRates, saveDrawRates as dbSaveDrawRates } from '../db/index.js';
import { defaultDrawRates, normalizeDrawRates } from '../drawRates.js';
import { api, publishBinding } from '../runtime.js';

const stored = normalizeDrawRates(dbLoadDrawRates());
let drawRates = stored.ok ? stored.rates : defaultDrawRates();
if (!stored.ok) dbSaveDrawRates(drawRates);

publishBinding('drawRates', () => drawRates, (value) => { drawRates = value; });

export const wsHandlers = {};
export const httpClaims = [];
export function handleHttp() {
  return false;
}
