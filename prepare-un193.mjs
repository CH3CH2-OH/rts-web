/**
 * 从 world-countries 原始 JSON 提取联合国 193 个会员国，输出精简清单 countries-un193.json。
 * 口径：unMember === true 且剔除观察员国梵蒂冈（VA）；巴勒斯坦为观察员国，本就不在 unMember。
 * 每条：{ cca2, name(中文), lat, lng, area, region }。坐标为国家地理中心（latlng）。
 *
 * 用法：node prepare-un193.mjs <raw-countries.json>
 * 输出：项目根目录 countries-un193.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const rawPath = process.argv[2] || path.join(here, 'countries-raw.json');
const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));

// 强制标准中文译名（覆盖数据里的英文、繁体或歧义名）
const ZH = {
  CN: '中国', SG: '新加坡', MK: '北马其顿', DO: '多米尼加', CD: '刚果（金）', CG: '刚果（布）',
  FM: '密克罗尼西亚联邦', BA: '波黑', IR: '伊朗', KP: '朝鲜', KR: '韩国', VN: '越南',
  DM: '多米尼克',
  LA: '老挝', BN: '文莱', KH: '柬埔寨', MM: '缅甸', TL: '东帝汶', CI: '科特迪瓦',
  CF: '中非', GQ: '赤道几内亚', GW: '几内亚比绍', CV: '佛得角', SL: '塞拉利昂', GM: '冈比亚',
  GN: '几内亚', BJ: '贝宁', TG: '多哥', BF: '布基纳法索', TD: '乍得', NE: '尼日尔',
  NG: '尼日利亚', CM: '喀麦隆', GA: '加蓬', AO: '安哥拉', MZ: '莫桑比克', KM: '科摩罗',
  SC: '塞舌尔', MU: '毛里求斯', LS: '莱索托', SZ: '斯威士兰', BW: '博茨瓦纳', ZW: '津巴布韦',
  ZM: '赞比亚', NA: '纳米比亚', MW: '马拉维', RW: '卢旺达', BI: '布隆迪', UG: '乌干达',
  KE: '肯尼亚', ET: '埃塞俄比亚', ER: '厄立特里亚', DJ: '吉布提', SO: '索马里', SS: '南苏丹',
  SD: '苏丹', TZ: '坦桑尼亚', LY: '利比亚', TN: '突尼斯', DZ: '阿尔及利亚', MA: '摩洛哥',
  MR: '毛里塔尼亚', SN: '塞内加尔', ML: '马里', LR: '利比里亚', GH: '加纳', RS: '塞尔维亚',
  ME: '黑山', AL: '阿尔巴尼亚', HR: '克罗地亚', SI: '斯洛文尼亚', SK: '斯洛伐克', CZ: '捷克',
  MK2: '北马其顿',
};

const EXCLUDE = new Set(['VA']); // 梵蒂冈：观察员国，非会员国

const out = [];
const warnings = [];
for (const c of raw) {
  if (c.unMember !== true) continue;
  if (EXCLUDE.has(c.cca2)) continue;
  const zh = ZH[c.cca2] || c.translations?.zho?.common || c.translations?.zho?.official || c.name.common;
  if (!Array.isArray(c.latlng) || c.latlng.length < 2) {
    warnings.push(`${c.cca2} 缺坐标`);
    continue;
  }
  out.push({
    cca2: c.cca2,
    name: zh,
    lat: c.latlng[0],
    lng: c.latlng[1],
    area: Math.round(c.area || 0),
    region: c.region || '',
  });
}

// 繁体检出提示（保留人工复核线索）
const traditional = out.filter((c) => /[馬來東國義務萬當會]/.test(c.name));
if (traditional.length) warnings.push('疑似繁体：' + traditional.map((c) => c.name).join('、'));

out.sort((a, b) => a.name.localeCompare(b.name, 'zh'));

const result = { count: out.length, countries: out };
fs.writeFileSync(path.join(here, 'countries-un193.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');

console.log(`输出 ${out.length} 国 → countries-un193.json`);
if (warnings.length) console.log('提示：\n  ' + warnings.join('\n  '));
if (out.length !== 193) console.error(`警告：数量 ${out.length} ≠ 193`);
