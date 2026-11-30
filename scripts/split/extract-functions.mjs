import fs from 'node:fs';

const dest = process.argv[2];
const names = process.argv.slice(3);
const dry = process.env.DRY === '1';
if (!dest || !names.length) {
  console.error('usage: node scripts/split/extract-functions.mjs <dest.js> <Name> ...');
  process.exit(1);
}

const indexPath = 'server/index.js';
let source = fs.readFileSync(indexPath, 'utf8');
const nl = source.includes('\r\n') ? '\r\n' : '\n';

function endOfDelimited(text, startIndex, opening) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const stack = [pairs[opening]];
  let quote = '';
  for (let i = startIndex + 1; i < text.length; i++) {
    const c = text[i];
    if (quote === '`') {
      if (c === '\\') { i++; continue; }
      if (c === '`') { quote = ''; continue; }
      if (c === '$' && text[i + 1] === '{') {
        quote = '';
        stack.push('`');
        stack.push('}');
        i++;
        continue;
      }
      continue;
    }
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      const next = text.indexOf('\n', i);
      i = next < 0 ? text.length : next;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const next = text.indexOf('*/', i + 2);
      i = next < 0 ? text.length : next + 1;
      continue;
    }
    if (c === '/') {
      let prev = i - 1;
      while (prev >= 0 && /\s/.test(text[prev])) prev--;
      const prevChar = text[prev] || '';
      if (!/[)\]\w$'"]/.test(prevChar)) {
        let classDepth = 0;
        for (let j = i + 1; j < text.length; j++) {
          const r = text[j];
          if (r === '\\') { j++; continue; }
          if (r === '[') classDepth++;
          else if (r === ']' && classDepth) classDepth--;
          else if (r === '/' && classDepth === 0) { i = j; break; }
        }
        continue;
      }
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{' || c === '(' || c === '[') stack.push(pairs[c]);
    else if (c === '}' || c === ')' || c === ']') {
      if (stack.at(-1) !== c) throw new Error(`mismatch ${c} at ${i}`);
      stack.pop();
      if (stack.at(-1) === '`') {
        stack.pop();
        quote = '`';
      }
      if (stack.length === 0) return i + 1;
    }
  }
  throw new Error(`unbalanced ${opening} at ${startIndex}`);
}

function extractFunction(text, name) {
  const re = new RegExp(`(?:^|\\n)((?:async\\s+)?function\\s+${name}\\s*\\()`, 'm');
  const match = re.exec(text);
  if (!match) return null;
  const start = match.index + (text[match.index] === '\n' ? 1 : 0);
  const paren = text.indexOf('(', start);
  const parenEnd = endOfDelimited(text, paren, '(');
  const brace = text.indexOf('{', parenEnd);
  const end = endOfDelimited(text, brace, '{');
  return { start, end, text: text.slice(start, end) };
}

function extractBinding(text, name) {
  const re = new RegExp(`(?:^|\\n)((?:let|const|var)\\s+${name}\\b)`, 'm');
  const match = re.exec(text);
  if (!match) return null;
  const start = match.index + (text[match.index] === '\n' ? 1 : 0);
  const eq = text.indexOf('=', start);
  if (eq < 0) return null;
  let i = eq + 1;
  while (text[i] === ' ' || text[i] === '\n' || text[i] === '\r') i++;
  let end;
  if (text[i] === '{' || text[i] === '[' || text[i] === '(') {
    end = endOfDelimited(text, i, text[i]);
    if (text[end] === ';') end++;
  } else {
    end = text.indexOf(';', i);
    if (end < 0) throw new Error(`no semicolon for ${name}`);
    end++;
  }
  return { start, end, text: text.slice(start, end).trimEnd() };
}

const pieces = [];
const ranges = [];
for (const name of names) {
  const found = extractFunction(source, name) || extractBinding(source, name);
  if (!found) {
    console.error('missing', name);
    process.exit(1);
  }
  pieces.push(found.text);
  ranges.push(found);
  if (dry) console.log('---', name, found.end - found.start, 'chars');
}

if (dry) {
  console.log(pieces[0].slice(0, 180));
  process.exit(0);
}

ranges.sort((a, b) => b.start - a.start);
for (const range of ranges) source = source.slice(0, range.start) + source.slice(range.end);

if (process.env.APPEND === '1') {
  let feature = fs.readFileSync(dest, 'utf8');
  const marker = '/* BEGIN API */';
  const at = feature.indexOf(marker);
  if (at < 0) throw new Error(`no API marker in ${dest}`);
  feature = feature.slice(0, at) + pieces.join(`${nl}${nl}`) + nl + nl + feature.slice(at);
  fs.writeFileSync(dest, feature);
  fs.writeFileSync(indexPath, source);
  console.log('appended', names.length, 'symbols to', dest);
  process.exit(0);
}

const importStart = source.indexOf("import http from 'node:http';");
const importEnd = source.indexOf("const __dirname");
const imports = source.slice(importStart, importEnd).replace(/import[\s\S]*?from\s+['"][^'"]+['"];?/g, (stmt) => {
  if (stmt.includes('./runtime.js') || stmt.includes('./features/')) return '';
  return stmt.replaceAll("from '../client/", "from '../../client/").replaceAll("from './", "from '../");
}).trim();

const body = [
  'import {',
  '  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,',
  '  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,',
  "} from '../runtime.js';",
  imports,
  '',
  pieces.join(`${nl}${nl}`),
  '',
  '/* BEGIN API */',
  'Object.assign(api, {});',
  '/* END API */',
  '',
  'export const wsHandlers = {};',
  'export const httpClaims = [];',
  'export function handleHttp(_req, _res, _url) {',
  '  return false;',
  '}',
  '',
].join(nl);

fs.writeFileSync(dest, body);
fs.writeFileSync(indexPath, source);
console.log('moved', names.length, 'symbols to', dest);
