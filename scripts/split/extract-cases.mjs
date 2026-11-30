import fs from 'node:fs';

const destPath = process.argv[2];
const messages = process.argv.slice(3);
const indexPath = 'server/index.js';
if (!destPath || !messages.length) {
  console.error('usage: node scripts/split/extract-cases.mjs <dest.js> <message> ...');
  process.exit(1);
}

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

function fnName(message) {
  return 'on' + message.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
}

let source = fs.readFileSync(indexPath, 'utf8');
const nl = source.includes('\r\n') ? '\r\n' : '\n';
const found = [];
for (const message of messages) {
  const marker = `case '${message}':`;
  const at = source.indexOf(marker);
  if (at < 0) throw new Error(`missing ${marker}`);
  let i = at + marker.length;
  while (source[i] === ' ' || source[i] === '\r' || source[i] === '\n') i++;
  if (source[i] !== '{') throw new Error(`${message} does not open a block`);
  const end = endOfDelimited(source, i, '{');
  const lineStart = source.lastIndexOf('\n', at) + 1;
  found.push({ message, start: lineStart, end, body: source.slice(i + 1, end - 1).replace(/^\r?\n/, '').replace(/\n[ ]+$/, '') });
}
found.sort((a, b) => b.start - a.start);
for (const item of found) source = source.slice(0, item.start) + source.slice(item.end);
fs.writeFileSync(indexPath, source);

const functions = found.slice().reverse().map((item) => `function ${fnName(item.message)}(p, msg) {${nl}${item.body}${nl}}`);
const table = found.slice().reverse().map((item) => `  '${item.message}': ${fnName(item.message)},`).join(nl);
let feature = fs.readFileSync(destPath, 'utf8');
const replacement = `${functions.join(`${nl}${nl}`)}${nl}${nl}export const wsHandlers = {${nl}${table}${nl}};`;
if (!feature.includes('export const wsHandlers = {};')) throw new Error('wsHandlers placeholder missing');
feature = feature.replace('export const wsHandlers = {};', replacement);
fs.writeFileSync(destPath, feature);
console.log('moved', found.length, 'cases');
