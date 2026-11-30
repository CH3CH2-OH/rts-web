import fs from 'node:fs';

const file = process.argv[2];
let source = fs.readFileSync(file, 'utf8');
const keywords = 'if for while switch catch with do return typeof throw delete void await yield of in new'.split(' ');
for (const word of keywords) {
  const pattern = new RegExp(`\\bapi\\.${word}\\b`, 'g');
  source = source.replace(pattern, word);
}
fs.writeFileSync(file, source);
console.log('rewound keywords in', file);
