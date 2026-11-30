import fs from 'node:fs';

const file = process.argv[2];
const source = fs.readFileSync(file, 'utf8');
const next = source.replace(/\bapi\.([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()/g, '$1');
fs.writeFileSync(file, next);
const left = next.match(/\bapi\.[A-Za-z_][A-Za-z0-9_]*(?=\s*\()/g) || [];
console.log('remaining api calls', left.length);
