import { pathToFileURL } from 'node:url';
import { readBotLogLines } from './botLog.js';

export function formatBotLogExport(rows) {
  const lines = [];
  const header = (rows || []).find((row) => row && row.t === 'match');
  if (header) {
    lines.push(`房间 ${header.roomId || ''} 第 ${header.round || 0} 局 ${header.mapName || ''}`.trim());
  }
  for (const row of rows || []) {
    if (!row || (row.t !== 'think' && row.t !== 'seize')) continue;
    lines.push(`第 ${row.day || 0} 天 ${row.name || ''} 钱${row.money ?? '-'} 粮${row.food ?? '-'} 兵${row.troops ?? '-'} 荣誉${row.honor ?? '-'}`);
    if (row.t === 'seize') {
      lines.push(`  seize ${row.command} ${row.ok ? '成功' : '被拒'}`);
      continue;
    }
    if (row.intent) {
      lines.push(`  意图 ${row.intent.stance || ''} ${row.intent.focusCityId || ''} ${row.intent.reason || ''}`.trim());
    }
    if (row.picked) {
      lines.push(`  阶段 ${row.picked.id || ''} ${row.picked.score ?? ''} ${row.picked.reason || ''}`.trim());
    }
    if (row.plan) {
      const goal = row.plan.goal && row.plan.goal.win ? row.plan.goal.win : '';
      const current = row.plan.current && row.plan.current.id ? row.plan.current.id : '';
      lines.push(`  计划 ${goal} ${row.plan.keep ? '维持' : '重算'} ${row.plan.reason || ''} ${current}`.trim());
    }
    const issues = Array.isArray(row.issues) ? row.issues : [];
    if (!issues.length) lines.push('  无指令');
    for (const issue of issues) {
      lines.push(`  ${issue.branch || ''} ${issue.command || ''} ${issue.ok ? '成功' : '被拒'}`.trim());
    }
  }
  return `${lines.join('\n')}\n`;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('用法: node server/botLogExport.js <日志文件>');
    process.exit(1);
  }
  process.stdout.write(formatBotLogExport(readBotLogLines(filePath)));
}
