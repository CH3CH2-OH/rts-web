/** 大厅指引的默认术语和条目。正式内容由管理后台「引导配置」保存，页面从 /api/guide 读取。 */

export const GUIDE_TERMS = {
  城池: '地图上可以占领、建造和驻兵的据点。打下后归自己，并开始产出。',
  主城: '开局分给自己的第一座城池。主城被打下后，这名玩家出局。',
  主公: '对局里选用的角色。主公决定开局能力和可用技能。',
  田地: '城池里的建筑。建成后提高粮草产出。',
  粮草: '对局资源之一，招兵和维持部队都要消耗粮草。',
  钱: '对局资源之一，建造和部分操作要花费钱。',
  兵: '对局里可调动的兵力。招兵后进入城池或部队。',
  荣誉: '对局资源之一，部分势力和奖励会用到荣誉。',
  部队: '从城池派出、在地图上移动和交战的兵力。',
  附庸: '被征服后归属自己的势力。附庸会按规则进贡。',
  内阁: '同一阵营里可以互相支援的玩家关系。',
  观星: '大厅里抽取主公和信物的入口。',
  元宝: '大厅商城使用的货币，可购买道具、主公和皮肤。',
  背包: '存放已获得道具、皮肤和信物的地方。',
  对局任务: '对局里当前要完成的目标列表，完成后计入进度。',
};

export const GUIDE_CATALOG = [
  {
    id: 'hall',
    title: '大厅',
    entries: [
      {
        id: 'hall-home',
        title: '游戏大厅',
        image: '/assets/ui/hall/hall-home-bg.jpg',
        body: '登录后进入游戏大厅。这里可以打开商城、好友、征战、主公和观星。右上角从左到右是指引、背包和创意工坊。',
      },
      {
        id: 'hall-bag',
        title: '背包与商城',
        image: '/assets/ui/hall/hall-tile-shop.png',
        body: '商城用元宝购买道具、主公和皮肤。买到的物品会进入背包，使用后在对局里生效。',
      },
      {
        id: 'hall-lord',
        title: '主公与观星',
        image: '/assets/ui/hall/gaze-bg.jpg',
        body: '主公界面查看已拥有和未拥有的主公。观星可以抽取新的主公。进入房间或匹配前，先选好本局要用的主公。',
      },
    ],
  },
  {
    id: 'match',
    title: '对局',
    entries: [
      {
        id: 'match-enter',
        title: '进入对局',
        image: '/assets/ui/hall/hall-bg-city-smoke.jpg',
        body: '从征战进入房间、匹配或排位。选好主公并准备后开始对局。开局每人有一座主城，主城被打下就会出局。',
      },
      {
        id: 'match-goal',
        title: '对局任务',
        image: '/assets/ui/hall/hall-bg-city-smoke.jpg',
        body: '对局任务列出当前要完成的目标。完成一条后进度增加。展开任务时可以对照地图上的城池操作。',
      },
      {
        id: 'match-res',
        title: '钱粮兵荣誉',
        image: '/assets/ui/hall/hall-home-bg.jpg',
        body: '对局里有钱、粮草、兵和荣誉。城池会持续产出。建造花费钱和粮草，招兵花费粮草并增加兵。',
      },
    ],
  },
  {
    id: 'city',
    title: '城池',
    entries: [
      {
        id: 'city-take',
        title: '占领城池',
        image: '/assets/ui/hall/hall-bg-city-smoke.jpg',
        body: '派出部队攻打城池。交战胜利后可以占领这座城池。占领后城池归自己，并开始产出。',
      },
      {
        id: 'city-build',
        title: '建造田地',
        image: '/assets/ui/hall/hall-home-bg.jpg',
        body: '点开自己的城池，进入建筑。建造田地会提高粮草产出。建造需要花费钱和粮草。',
      },
      {
        id: 'city-recruit',
        title: '招兵',
        image: '/assets/ui/hall/hall-tile-lord.png',
        body: '在自己的城池里招兵。招兵消耗粮草，完成后兵进入这座城池，之后可以编成部队派出。',
      },
    ],
  },
  {
    id: 'army',
    title: '部队与势力',
    entries: [
      {
        id: 'army-march',
        title: '出征',
        image: '/assets/ui/hall/hall-bg-city-smoke.jpg',
        body: '从城池选出部队和数量后出征。部队沿地图移动，到达目标城池后开始交战。',
      },
      {
        id: 'army-vassal',
        title: '附庸与内阁',
        image: '/assets/ui/hall/hall-tile-friend.png',
        body: '打下其他玩家后可以收为附庸。内阁是可以互相支援的同伴。势力和外交都在对局里处理。',
      },
    ],
  },
];

export function markGuideTerms(text, terms = GUIDE_TERMS) {
  const source = String(text || '');
  const names = Object.keys(terms || {}).sort((a, b) => b.length - a.length || a.localeCompare(b, 'zh'));
  const parts = [];
  let index = 0;
  while (index < source.length) {
    let hit = '';
    for (const name of names) {
      if (name && source.startsWith(name, index)) {
        hit = name;
        break;
      }
    }
    if (hit) {
      parts.push({ text: hit, term: hit });
      index += hit.length;
      continue;
    }
    const last = parts[parts.length - 1];
    if (last && !last.term) last.text += source[index];
    else parts.push({ text: source[index], term: '' });
    index += 1;
  }
  return parts;
}

export function searchGuideEntries(catalog, query) {
  const needle = String(query || '').trim();
  const rows = [];
  for (const category of catalog || []) {
    for (const entry of category.entries || []) {
      const hay = `${category.title || ''}${entry.title || ''}${entry.body || ''}`;
      if (!needle || hay.includes(needle)) {
        rows.push({
          ...entry,
          categoryId: category.id,
          categoryTitle: category.title,
        });
      }
    }
  }
  return rows;
}
