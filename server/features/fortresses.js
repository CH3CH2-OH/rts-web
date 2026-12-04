import { api, state } from '../runtime.js';

export const wsHandlers = {};
export const httpClaims = [];
export function handleHttp() {
  return false;
}

function fortressSnapshot() {
  return [...state.fortresses.entries()];
}

function restoreFortresses(entries) {
  state.fortresses = new Map(Array.isArray(entries) ? entries : []);
}

Object.assign(api, { fortressSnapshot, restoreFortresses });
