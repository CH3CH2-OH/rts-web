/**
 * 地形装饰。一格最多一件，叠在地形贴图上面。
 * 编码按素材 id 字母序排成两位 36 进制，空装饰是 ".."。
 */
import { SQRT3 } from './hex.js';

export const DECOR_EMPTY = '..';

export const DECOR_LIST = Object.freeze([
  {
    "code": "00",
    "id": "alchemistsLab00",
    "file": "alchemistsLab00.png",
    "name": "炼金室00",
    "group": "工坊"
  },
  {
    "code": "01",
    "id": "archeryRange00",
    "file": "archeryRange00.png",
    "name": "靶场00",
    "group": "军营"
  },
  {
    "code": "02",
    "id": "banditCamp00",
    "file": "banditCamp00.png",
    "name": "强盗营00",
    "group": "军营"
  },
  {
    "code": "03",
    "id": "barn00",
    "file": "barn00.png",
    "name": "谷仓00",
    "group": "农牧"
  },
  {
    "code": "04",
    "id": "barnWood00",
    "file": "barnWood00.png",
    "name": "木谷仓00",
    "group": "农牧"
  },
  {
    "code": "05",
    "id": "barracks00",
    "file": "barracks00.png",
    "name": "兵营00",
    "group": "军营"
  },
  {
    "code": "06",
    "id": "barrels00",
    "file": "barrels00.png",
    "name": "木桶00",
    "group": "工坊"
  },
  {
    "code": "07",
    "id": "barrels01",
    "file": "barrels01.png",
    "name": "木桶01",
    "group": "工坊"
  },
  {
    "code": "08",
    "id": "barrow00",
    "file": "barrow00.png",
    "name": "古墓00",
    "group": "奇观"
  },
  {
    "code": "09",
    "id": "barrow01",
    "file": "barrow01.png",
    "name": "古墓01",
    "group": "奇观"
  },
  {
    "code": "0a",
    "id": "barrow02",
    "file": "barrow02.png",
    "name": "古墓02",
    "group": "奇观"
  },
  {
    "code": "0b",
    "id": "barrow03",
    "file": "barrow03.png",
    "name": "古墓03",
    "group": "奇观"
  },
  {
    "code": "0c",
    "id": "castle",
    "file": "civ6Fort.png",
    "name": "堡垒",
    "group": "城堡"
  },
  {
    "code": "0d",
    "id": "castle2",
    "file": "castle2.png",
    "name": "城堡2",
    "group": "城堡"
  },
  {
    "code": "0e",
    "id": "castle3",
    "file": "castle3.png",
    "name": "城堡3",
    "group": "城堡"
  },
  {
    "code": "0f",
    "id": "castleFortified",
    "file": "castleFortified.png",
    "name": "加固城堡",
    "group": "城堡"
  },
  {
    "code": "0g",
    "id": "castleRuinDirt",
    "file": "castleRuinDirt.png",
    "name": "土堡废墟",
    "group": "城堡"
  },
  {
    "code": "0h",
    "id": "castleRuinForest",
    "file": "castleRuinForest.png",
    "name": "林堡废墟",
    "group": "城堡"
  },
  {
    "code": "0i",
    "id": "castleRuinMarsh",
    "file": "castleRuinMarsh.png",
    "name": "泽堡废墟",
    "group": "城堡"
  },
  {
    "code": "0j",
    "id": "chickenCoop00",
    "file": "chickenCoop00.png",
    "name": "鸡舍00",
    "group": "农牧"
  },
  {
    "code": "0k",
    "id": "chickenCoop00_chickens",
    "file": "chickenCoop00_chickens.png",
    "name": "鸡舍00·鸡",
    "group": "农牧"
  },
  {
    "code": "0l",
    "id": "church00",
    "file": "church00.png",
    "name": "教堂00",
    "group": "神庙"
  },
  {
    "code": "0m",
    "id": "clayPit00",
    "file": "clayPit00.png",
    "name": "黏土坑00",
    "group": "工坊"
  },
  {
    "code": "0n",
    "id": "clayPit01",
    "file": "clayPit01.png",
    "name": "黏土坑01",
    "group": "工坊"
  },
  {
    "code": "0o",
    "id": "cookhouse00",
    "file": "cookhouse00.png",
    "name": "伙房00",
    "group": "工坊"
  },
  {
    "code": "0p",
    "id": "corral00",
    "file": "corral00.png",
    "name": "畜栏00",
    "group": "农牧"
  },
  {
    "code": "0q",
    "id": "corral00_cows",
    "file": "corral00_cows.png",
    "name": "畜栏00·牛",
    "group": "农牧"
  },
  {
    "code": "0r",
    "id": "corral01",
    "file": "corral01.png",
    "name": "畜栏01",
    "group": "农牧"
  },
  {
    "code": "0s",
    "id": "corral01_cows",
    "file": "corral01_cows.png",
    "name": "畜栏01·牛",
    "group": "农牧"
  },
  {
    "code": "0t",
    "id": "corral02",
    "file": "corral02.png",
    "name": "畜栏02",
    "group": "农牧"
  },
  {
    "code": "0u",
    "id": "corral02_cows",
    "file": "corral02_cows.png",
    "name": "畜栏02·牛",
    "group": "农牧"
  },
  {
    "code": "0v",
    "id": "desertRuins00",
    "file": "desertRuins00.png",
    "name": "沙漠遗迹00",
    "group": "奇观"
  },
  {
    "code": "0w",
    "id": "desertRuins01",
    "file": "desertRuins01.png",
    "name": "沙漠遗迹01",
    "group": "奇观"
  },
  {
    "code": "0x",
    "id": "desertRuins02",
    "file": "desertRuins02.png",
    "name": "沙漠遗迹02",
    "group": "奇观"
  },
  {
    "code": "0y",
    "id": "desertRuins03",
    "file": "desertRuins03.png",
    "name": "沙漠遗迹03",
    "group": "奇观"
  },
  {
    "code": "0z",
    "id": "desertRuins04",
    "file": "desertRuins04.png",
    "name": "沙漠遗迹04",
    "group": "奇观"
  },
  {
    "code": "10",
    "id": "dwarfFortress00",
    "file": "dwarfFortress00.png",
    "name": "矮人要塞00",
    "group": "城堡"
  },
  {
    "code": "11",
    "id": "elvenLodge",
    "file": "elvenLodge.png",
    "name": "精灵居所",
    "group": "奇观"
  },
  {
    "code": "12",
    "id": "farm00",
    "file": "civ6Farm.png",
    "name": "农场00",
    "group": "农牧"
  },
  {
    "code": "13",
    "id": "farm01",
    "file": "civ6Farm.png",
    "name": "农场01",
    "group": "农牧"
  },
  {
    "code": "14",
    "id": "farm02",
    "file": "civ6TerraceFarm.png",
    "name": "农场02",
    "group": "农牧"
  },
  {
    "code": "15",
    "id": "farm03",
    "file": "civ6TerraceFarm.png",
    "name": "农场03",
    "group": "农牧"
  },
  {
    "code": "16",
    "id": "farmBarn00",
    "file": "civ6Farm.png",
    "name": "农场谷仓00",
    "group": "农牧"
  },
  {
    "code": "17",
    "id": "farmSilo00",
    "file": "civ6Farm.png",
    "name": "农场筒仓00",
    "group": "农牧"
  },
  {
    "code": "18",
    "id": "field00",
    "file": "civ6Farm.png",
    "name": "田地00",
    "group": "农牧"
  },
  {
    "code": "19",
    "id": "field01",
    "file": "civ6TerraceFarm.png",
    "name": "田地01",
    "group": "农牧"
  },
  {
    "code": "1a",
    "id": "field02",
    "file": "civ6Farm.png",
    "name": "田地02",
    "group": "农牧"
  },
  {
    "code": "1b",
    "id": "field03",
    "file": "civ6TerraceFarm.png",
    "name": "田地03",
    "group": "农牧"
  },
  {
    "code": "1c",
    "id": "field04",
    "file": "civ6Farm.png",
    "name": "田地04",
    "group": "农牧"
  },
  {
    "code": "1d",
    "id": "field05",
    "file": "civ6TerraceFarm.png",
    "name": "田地05",
    "group": "农牧"
  },
  {
    "code": "1e",
    "id": "field06",
    "file": "civ6Farm.png",
    "name": "田地06",
    "group": "农牧"
  },
  {
    "code": "1f",
    "id": "field07",
    "file": "civ6TerraceFarm.png",
    "name": "田地07",
    "group": "农牧"
  },
  {
    "code": "1g",
    "id": "field08",
    "file": "civ6Farm.png",
    "name": "田地08",
    "group": "农牧"
  },
  {
    "code": "1h",
    "id": "field09",
    "file": "civ6TerraceFarm.png",
    "name": "田地09",
    "group": "农牧"
  },
  {
    "code": "1i",
    "id": "field10",
    "file": "civ6Farm.png",
    "name": "田地10",
    "group": "农牧"
  },
  {
    "code": "1j",
    "id": "field11",
    "file": "civ6TerraceFarm.png",
    "name": "田地11",
    "group": "农牧"
  },
  {
    "code": "1k",
    "id": "field12",
    "file": "civ6Farm.png",
    "name": "田地12",
    "group": "农牧"
  },
  {
    "code": "1l",
    "id": "field13",
    "file": "civ6TerraceFarm.png",
    "name": "田地13",
    "group": "农牧"
  },
  {
    "code": "1m",
    "id": "field14",
    "file": "civ6Farm.png",
    "name": "田地14",
    "group": "农牧"
  },
  {
    "code": "1n",
    "id": "field15",
    "file": "civ6TerraceFarm.png",
    "name": "田地15",
    "group": "农牧"
  },
  {
    "code": "1o",
    "id": "field16",
    "file": "civ6Farm.png",
    "name": "田地16",
    "group": "农牧"
  },
  {
    "code": "1p",
    "id": "flockChickens00",
    "file": "flockChickens00.png",
    "name": "鸡群00",
    "group": "农牧"
  },
  {
    "code": "1q",
    "id": "flockSheep00",
    "file": "flockSheep00.png",
    "name": "羊群00",
    "group": "农牧"
  },
  {
    "code": "1r",
    "id": "forester_hut00",
    "file": "forester_hut00.png",
    "name": "林务小屋00",
    "group": "工坊"
  },
  {
    "code": "1s",
    "id": "forester_hut01",
    "file": "forester_hut01.png",
    "name": "林务小屋01",
    "group": "工坊"
  },
  {
    "code": "1t",
    "id": "forester_hut02",
    "file": "forester_hut02.png",
    "name": "林务小屋02",
    "group": "工坊"
  },
  {
    "code": "1u",
    "id": "forester_shed00",
    "file": "forester_shed00.png",
    "name": "林务棚00",
    "group": "工坊"
  },
  {
    "code": "1v",
    "id": "forester_stumps00",
    "file": "forester_stumps00.png",
    "name": "树桩00",
    "group": "工坊"
  },
  {
    "code": "1w",
    "id": "forester_stumps01",
    "file": "forester_stumps01.png",
    "name": "树桩01",
    "group": "工坊"
  },
  {
    "code": "1x",
    "id": "foresterHut00",
    "file": "foresterHut00.png",
    "name": "林务小屋00",
    "group": "工坊"
  },
  {
    "code": "1y",
    "id": "foresterHut01",
    "file": "foresterHut01.png",
    "name": "林务小屋01",
    "group": "工坊"
  },
  {
    "code": "1z",
    "id": "foresterHut02",
    "file": "foresterHut02.png",
    "name": "林务小屋02",
    "group": "工坊"
  },
  {
    "code": "20",
    "id": "foresterShed00",
    "file": "foresterShed00.png",
    "name": "林务棚00",
    "group": "工坊"
  },
  {
    "code": "21",
    "id": "foresterStumps00",
    "file": "foresterStumps00.png",
    "name": "树桩00",
    "group": "工坊"
  },
  {
    "code": "22",
    "id": "foresterStumps01",
    "file": "foresterStumps01.png",
    "name": "树桩01",
    "group": "工坊"
  },
  {
    "code": "23",
    "id": "fountain00",
    "file": "fountain00.png",
    "name": "喷泉00",
    "group": "奇观"
  },
  {
    "code": "24",
    "id": "granary00",
    "file": "granary00.png",
    "name": "粮仓00",
    "group": "农牧"
  },
  {
    "code": "25",
    "id": "granary01",
    "file": "granary01.png",
    "name": "粮仓01",
    "group": "农牧"
  },
  {
    "code": "26",
    "id": "granaryStone00",
    "file": "granaryStone00.png",
    "name": "石粮仓00",
    "group": "农牧"
  },
  {
    "code": "27",
    "id": "granaryStone01",
    "file": "granaryStone01.png",
    "name": "石粮仓01",
    "group": "农牧"
  },
  {
    "code": "28",
    "id": "granaryThatched00",
    "file": "granaryThatched00.png",
    "name": "茅草粮仓00",
    "group": "农牧"
  },
  {
    "code": "29",
    "id": "granaryWoodA00",
    "file": "granaryWoodA00.png",
    "name": "木粮仓A00",
    "group": "农牧"
  },
  {
    "code": "2a",
    "id": "granaryWoodB00",
    "file": "granaryWoodB00.png",
    "name": "木粮仓B00",
    "group": "农牧"
  },
  {
    "code": "2b",
    "id": "granaryWoodC00",
    "file": "granaryWoodC00.png",
    "name": "木粮仓C00",
    "group": "农牧"
  },
  {
    "code": "2c",
    "id": "granaryWoodC01",
    "file": "granaryWoodC01.png",
    "name": "木粮仓C01",
    "group": "农牧"
  },
  {
    "code": "2d",
    "id": "graveyard00",
    "file": "graveyard00.png",
    "name": "墓地00",
    "group": "神庙"
  },
  {
    "code": "2e",
    "id": "halfling_village00",
    "file": "halfling_village00.png",
    "name": "半身人村00",
    "group": "村庄"
  },
  {
    "code": "2f",
    "id": "halflingHouse00",
    "file": "halflingHouse00.png",
    "name": "半身人屋00",
    "group": "村庄"
  },
  {
    "code": "2g",
    "id": "halflingHouse01",
    "file": "halflingHouse01.png",
    "name": "半身人屋01",
    "group": "村庄"
  },
  {
    "code": "2h",
    "id": "halflingHouse02",
    "file": "halflingHouse02.png",
    "name": "半身人屋02",
    "group": "村庄"
  },
  {
    "code": "2i",
    "id": "halflingHouse03",
    "file": "halflingHouse03.png",
    "name": "半身人屋03",
    "group": "村庄"
  },
  {
    "code": "2j",
    "id": "halflingHouse04",
    "file": "halflingHouse04.png",
    "name": "半身人屋04",
    "group": "村庄"
  },
  {
    "code": "2k",
    "id": "halflingHouse05",
    "file": "halflingHouse05.png",
    "name": "半身人屋05",
    "group": "村庄"
  },
  {
    "code": "2l",
    "id": "halflingVillage00",
    "file": "halflingVillage00.png",
    "name": "半身人村00",
    "group": "村庄"
  },
  {
    "code": "2m",
    "id": "haystack00",
    "file": "haystack00.png",
    "name": "草垛00",
    "group": "农牧"
  },
  {
    "code": "2n",
    "id": "haystack01",
    "file": "haystack01.png",
    "name": "草垛01",
    "group": "农牧"
  },
  {
    "code": "2o",
    "id": "herdCows00",
    "file": "herdCows00.png",
    "name": "牛群00",
    "group": "农牧"
  },
  {
    "code": "2p",
    "id": "herdPigs00",
    "file": "herdPigs00.png",
    "name": "猪群00",
    "group": "农牧"
  },
  {
    "code": "2q",
    "id": "house00",
    "file": "house00.png",
    "name": "民居00",
    "group": "村庄"
  },
  {
    "code": "2r",
    "id": "house01",
    "file": "house01.png",
    "name": "民居01",
    "group": "村庄"
  },
  {
    "code": "2s",
    "id": "house02",
    "file": "house02.png",
    "name": "民居02",
    "group": "村庄"
  },
  {
    "code": "2t",
    "id": "house03",
    "file": "house03.png",
    "name": "民居03",
    "group": "村庄"
  },
  {
    "code": "2u",
    "id": "house04",
    "file": "house04.png",
    "name": "民居04",
    "group": "村庄"
  },
  {
    "code": "2v",
    "id": "house05",
    "file": "house05.png",
    "name": "民居05",
    "group": "村庄"
  },
  {
    "code": "2w",
    "id": "house06",
    "file": "house06.png",
    "name": "民居06",
    "group": "村庄"
  },
  {
    "code": "2x",
    "id": "house07",
    "file": "house07.png",
    "name": "民居07",
    "group": "村庄"
  },
  {
    "code": "2y",
    "id": "house08",
    "file": "house08.png",
    "name": "民居08",
    "group": "村庄"
  },
  {
    "code": "2z",
    "id": "house09",
    "file": "house09.png",
    "name": "民居09",
    "group": "村庄"
  },
  {
    "code": "30",
    "id": "house10",
    "file": "house10.png",
    "name": "民居10",
    "group": "村庄"
  },
  {
    "code": "31",
    "id": "house11",
    "file": "house11.png",
    "name": "民居11",
    "group": "村庄"
  },
  {
    "code": "32",
    "id": "house12",
    "file": "house12.png",
    "name": "民居12",
    "group": "村庄"
  },
  {
    "code": "33",
    "id": "house13",
    "file": "house13.png",
    "name": "民居13",
    "group": "村庄"
  },
  {
    "code": "34",
    "id": "house14",
    "file": "house14.png",
    "name": "民居14",
    "group": "村庄"
  },
  {
    "code": "35",
    "id": "house15",
    "file": "house15.png",
    "name": "民居15",
    "group": "村庄"
  },
  {
    "code": "36",
    "id": "houseAdobe00",
    "file": "houseAdobe00.png",
    "name": "土坯房00",
    "group": "村庄"
  },
  {
    "code": "37",
    "id": "houseLonghouse00",
    "file": "houseLonghouse00.png",
    "name": "长屋00",
    "group": "村庄"
  },
  {
    "code": "38",
    "id": "houseRoundHut00",
    "file": "houseRoundHut00.png",
    "name": "圆屋00",
    "group": "村庄"
  },
  {
    "code": "39",
    "id": "houseThatched00",
    "file": "houseThatched00.png",
    "name": "茅屋00",
    "group": "村庄"
  },
  {
    "code": "3a",
    "id": "houseThatched01",
    "file": "houseThatched01.png",
    "name": "茅屋01",
    "group": "村庄"
  },
  {
    "code": "3b",
    "id": "houseThatched02",
    "file": "houseThatched02.png",
    "name": "茅屋02",
    "group": "村庄"
  },
  {
    "code": "3c",
    "id": "houseThatched03",
    "file": "houseThatched03.png",
    "name": "茅屋03",
    "group": "村庄"
  },
  {
    "code": "3d",
    "id": "houseThatched04",
    "file": "houseThatched04.png",
    "name": "茅屋04",
    "group": "村庄"
  },
  {
    "code": "3e",
    "id": "houseThatched05",
    "file": "houseThatched05.png",
    "name": "茅屋05",
    "group": "村庄"
  },
  {
    "code": "3f",
    "id": "houseThatched06",
    "file": "houseThatched06.png",
    "name": "茅屋06",
    "group": "村庄"
  },
  {
    "code": "3g",
    "id": "houseThatched07",
    "file": "houseThatched07.png",
    "name": "茅屋07",
    "group": "村庄"
  },
  {
    "code": "3h",
    "id": "houseWood00",
    "file": "houseWood00.png",
    "name": "木屋00",
    "group": "村庄"
  },
  {
    "code": "3i",
    "id": "houseWood01",
    "file": "houseWood01.png",
    "name": "木屋01",
    "group": "村庄"
  },
  {
    "code": "3j",
    "id": "houseWood02",
    "file": "houseWood02.png",
    "name": "木屋02",
    "group": "村庄"
  },
  {
    "code": "3k",
    "id": "houseWood03",
    "file": "houseWood03.png",
    "name": "木屋03",
    "group": "村庄"
  },
  {
    "code": "3l",
    "id": "houseWood04",
    "file": "houseWood04.png",
    "name": "木屋04",
    "group": "村庄"
  },
  {
    "code": "3m",
    "id": "houseWood05",
    "file": "houseWood05.png",
    "name": "木屋05",
    "group": "村庄"
  },
  {
    "code": "3n",
    "id": "houseWood06",
    "file": "houseWood06.png",
    "name": "木屋06",
    "group": "村庄"
  },
  {
    "code": "3o",
    "id": "houseYurt00",
    "file": "houseYurt00.png",
    "name": "毡帐00",
    "group": "村庄"
  },
  {
    "code": "3p",
    "id": "inn",
    "file": "inn.png",
    "name": "旅店",
    "group": "村庄"
  },
  {
    "code": "3q",
    "id": "innMossy",
    "file": "innMossy.png",
    "name": "苔藓旅店",
    "group": "村庄"
  },
  {
    "code": "3r",
    "id": "loggingCamp00",
    "file": "loggingCamp00.png",
    "name": "伐木营00",
    "group": "工坊"
  },
  {
    "code": "3s",
    "id": "loggingCamp01",
    "file": "loggingCamp01.png",
    "name": "伐木营01",
    "group": "工坊"
  },
  {
    "code": "3t",
    "id": "marketplace00",
    "file": "marketplace00.png",
    "name": "市集00",
    "group": "工坊"
  },
  {
    "code": "3u",
    "id": "mine00",
    "file": "mine00.png",
    "name": "矿井00",
    "group": "工坊"
  },
  {
    "code": "3v",
    "id": "mine01",
    "file": "mine01.png",
    "name": "矿井01",
    "group": "工坊"
  },
  {
    "code": "3w",
    "id": "mine02",
    "file": "mine02.png",
    "name": "矿井02",
    "group": "工坊"
  },
  {
    "code": "3x",
    "id": "mine03",
    "file": "mine03.png",
    "name": "矿井03",
    "group": "工坊"
  },
  {
    "code": "3y",
    "id": "mines00",
    "file": "mines00.png",
    "name": "矿洞00",
    "group": "工坊"
  },
  {
    "code": "3z",
    "id": "mines01",
    "file": "mines01.png",
    "name": "矿洞01",
    "group": "工坊"
  },
  {
    "code": "40",
    "id": "mines02",
    "file": "mines02.png",
    "name": "矿洞02",
    "group": "工坊"
  },
  {
    "code": "41",
    "id": "mines03",
    "file": "mines03.png",
    "name": "矿洞03",
    "group": "工坊"
  },
  {
    "code": "42",
    "id": "mines04",
    "file": "mines04.png",
    "name": "矿洞04",
    "group": "工坊"
  },
  {
    "code": "43",
    "id": "mines05",
    "file": "mines05.png",
    "name": "矿洞05",
    "group": "工坊"
  },
  {
    "code": "44",
    "id": "mountainCastle00",
    "file": "mountainCastle00.png",
    "name": "山城00",
    "group": "城堡"
  },
  {
    "code": "45",
    "id": "mountainFortress",
    "file": "mountainFortress.png",
    "name": "山寨",
    "group": "城堡"
  },
  {
    "code": "46",
    "id": "necroCastle",
    "file": "necroCastle.png",
    "name": "死灵城堡",
    "group": "城堡"
  },
  {
    "code": "47",
    "id": "oasis00",
    "file": "oasis00.png",
    "name": "绿洲00",
    "group": "奇观"
  },
  {
    "code": "48",
    "id": "oasis01",
    "file": "oasis01.png",
    "name": "绿洲01",
    "group": "奇观"
  },
  {
    "code": "49",
    "id": "obelisk00",
    "file": "obelisk00.png",
    "name": "方尖碑00",
    "group": "神庙"
  },
  {
    "code": "4a",
    "id": "pasture00",
    "file": "civ6Pasture.png",
    "name": "牧场00",
    "group": "农牧"
  },
  {
    "code": "4b",
    "id": "pasture00_sheep",
    "file": "civ6Pasture.png",
    "name": "牧场00·羊",
    "group": "农牧"
  },
  {
    "code": "4c",
    "id": "pen00",
    "file": "pen00.png",
    "name": "猪圈00",
    "group": "农牧"
  },
  {
    "code": "4d",
    "id": "pen00_pigs",
    "file": "pen00_pigs.png",
    "name": "猪圈00·猪",
    "group": "农牧"
  },
  {
    "code": "4e",
    "id": "pyramid00",
    "file": "pyramid00.png",
    "name": "金字塔00",
    "group": "奇观"
  },
  {
    "code": "4f",
    "id": "pyramidSmall00",
    "file": "pyramidSmall00.png",
    "name": "小金字塔00",
    "group": "奇观"
  },
  {
    "code": "4g",
    "id": "pyramidSmall01",
    "file": "pyramidSmall01.png",
    "name": "小金字塔01",
    "group": "奇观"
  },
  {
    "code": "4h",
    "id": "scriptorium00",
    "file": "scriptorium00.png",
    "name": "抄写室00",
    "group": "工坊"
  },
  {
    "code": "4i",
    "id": "sign00",
    "file": "sign00.png",
    "name": "路牌00",
    "group": "村庄"
  },
  {
    "code": "4j",
    "id": "sign01",
    "file": "sign01.png",
    "name": "路牌01",
    "group": "村庄"
  },
  {
    "code": "4k",
    "id": "smithy",
    "file": "smithy.png",
    "name": "铁匠铺",
    "group": "工坊"
  },
  {
    "code": "4l",
    "id": "sphinx00",
    "file": "sphinx00.png",
    "name": "狮身人面00",
    "group": "奇观"
  },
  {
    "code": "4m",
    "id": "standingStones",
    "file": "standingStones.png",
    "name": "立石",
    "group": "神庙"
  },
  {
    "code": "4n",
    "id": "standingStonesMossy",
    "file": "standingStonesMossy.png",
    "name": "苔藓立石",
    "group": "神庙"
  },
  {
    "code": "4o",
    "id": "strongholdDarkWood00",
    "file": "strongholdDarkWood00.png",
    "name": "暗木寨00",
    "group": "城堡"
  },
  {
    "code": "4p",
    "id": "strongholdStakes00",
    "file": "civ6Pa.png",
    "name": "帕堡",
    "group": "城堡"
  },
  {
    "code": "4q",
    "id": "strongholdThatched00",
    "file": "strongholdThatched00.png",
    "name": "茅草寨00",
    "group": "城堡"
  },
  {
    "code": "4r",
    "id": "strongholdWood00",
    "file": "strongholdWood00.png",
    "name": "木寨00",
    "group": "城堡"
  },
  {
    "code": "4s",
    "id": "teleportationCircle00",
    "file": "teleportationCircle00.png",
    "name": "传送圈00",
    "group": "奇观"
  },
  {
    "code": "4t",
    "id": "teleportationCircle00_blue",
    "file": "teleportationCircle00_blue.png",
    "name": "传送圈00·蓝",
    "group": "奇观"
  },
  {
    "code": "4u",
    "id": "teleportationCircle00_green",
    "file": "teleportationCircle00_green.png",
    "name": "传送圈00·绿",
    "group": "奇观"
  },
  {
    "code": "4v",
    "id": "teleportationCircle00_red",
    "file": "teleportationCircle00_red.png",
    "name": "传送圈00·红",
    "group": "奇观"
  },
  {
    "code": "4w",
    "id": "teleportMachine00",
    "file": "teleportMachine00.png",
    "name": "传送阵00",
    "group": "奇观"
  },
  {
    "code": "4x",
    "id": "teleportMachine00_blue",
    "file": "teleportMachine00_blue.png",
    "name": "传送阵00·蓝",
    "group": "奇观"
  },
  {
    "code": "4y",
    "id": "teleportMachine00_green",
    "file": "teleportMachine00_green.png",
    "name": "传送阵00·绿",
    "group": "奇观"
  },
  {
    "code": "4z",
    "id": "teleportMachine00_red",
    "file": "teleportMachine00_red.png",
    "name": "传送阵00·红",
    "group": "奇观"
  },
  {
    "code": "50",
    "id": "temple",
    "file": "temple.png",
    "name": "神殿",
    "group": "神庙"
  },
  {
    "code": "51",
    "id": "templeRuins",
    "file": "templeRuins.png",
    "name": "神殿废墟",
    "group": "神庙"
  },
  {
    "code": "52",
    "id": "tent00",
    "file": "tent00.png",
    "name": "帐篷00",
    "group": "村庄"
  },
  {
    "code": "53",
    "id": "treeA00",
    "file": "treeA00.png",
    "name": "树00",
    "group": "树木"
  },
  {
    "code": "54",
    "id": "treeA01",
    "file": "treeA01.png",
    "name": "树01",
    "group": "树木"
  },
  {
    "code": "55",
    "id": "treeA02",
    "file": "treeA02.png",
    "name": "树02",
    "group": "树木"
  },
  {
    "code": "56",
    "id": "treesA_cluster00",
    "file": "civ6Plantation.png",
    "name": "树丛00",
    "group": "树木"
  },
  {
    "code": "57",
    "id": "treesA_cluster01",
    "file": "civ6Plantation.png",
    "name": "树丛01",
    "group": "树木"
  },
  {
    "code": "58",
    "id": "treesA_line00",
    "file": "treesA_line00.png",
    "name": "树列00",
    "group": "树木"
  },
  {
    "code": "59",
    "id": "treesA_line01",
    "file": "treesA_line01.png",
    "name": "树列01",
    "group": "树木"
  },
  {
    "code": "5a",
    "id": "treesA_line02",
    "file": "civ6Plantation.png",
    "name": "树列02",
    "group": "树木"
  },
  {
    "code": "5b",
    "id": "treesA_line03",
    "file": "civ6Plantation.png",
    "name": "树列03",
    "group": "树木"
  },
  {
    "code": "5c",
    "id": "treesA_line04",
    "file": "civ6Plantation.png",
    "name": "树列04",
    "group": "树木"
  },
  {
    "code": "5d",
    "id": "treesA_line05",
    "file": "civ6Plantation.png",
    "name": "树列05",
    "group": "树木"
  },
  {
    "code": "5e",
    "id": "undergroundPassage00",
    "file": "undergroundPassage00.png",
    "name": "地道00",
    "group": "奇观"
  },
  {
    "code": "5f",
    "id": "undergroundPassageClosed00",
    "file": "undergroundPassageClosed00.png",
    "name": "封闭地道00",
    "group": "奇观"
  },
  {
    "code": "5g",
    "id": "undergroundPassageOpen00",
    "file": "undergroundPassageOpen00.png",
    "name": "敞开地道00",
    "group": "奇观"
  },
  {
    "code": "5h",
    "id": "village00",
    "file": "village00.png",
    "name": "村庄00",
    "group": "村庄"
  },
  {
    "code": "5i",
    "id": "village01",
    "file": "village01.png",
    "name": "村庄01",
    "group": "村庄"
  },
  {
    "code": "5j",
    "id": "village02",
    "file": "village02.png",
    "name": "村庄02",
    "group": "村庄"
  },
  {
    "code": "5k",
    "id": "village03",
    "file": "village03.png",
    "name": "村庄03",
    "group": "村庄"
  },
  {
    "code": "5l",
    "id": "villageHalflingDecor00",
    "file": "villageHalflingDecor00.png",
    "name": "半身人村落00",
    "group": "村庄"
  },
  {
    "code": "5m",
    "id": "villageRuin00",
    "file": "villageRuin00.png",
    "name": "村庄废墟00",
    "group": "村庄"
  },
  {
    "code": "5n",
    "id": "villageRuin01",
    "file": "villageRuin01.png",
    "name": "村庄废墟01",
    "group": "村庄"
  },
  {
    "code": "5o",
    "id": "villageRuin02",
    "file": "villageRuin02.png",
    "name": "村庄废墟02",
    "group": "村庄"
  },
  {
    "code": "5p",
    "id": "villageRuin03",
    "file": "villageRuin03.png",
    "name": "村庄废墟03",
    "group": "村庄"
  },
  {
    "code": "5q",
    "id": "villageSmall00",
    "file": "villageSmall00.png",
    "name": "小村庄00",
    "group": "村庄"
  },
  {
    "code": "5r",
    "id": "villageSmall01",
    "file": "villageSmall01.png",
    "name": "小村庄01",
    "group": "村庄"
  },
  {
    "code": "5s",
    "id": "villageSmall02",
    "file": "villageSmall02.png",
    "name": "小村庄02",
    "group": "村庄"
  },
  {
    "code": "5t",
    "id": "villageSmall03",
    "file": "villageSmall03.png",
    "name": "小村庄03",
    "group": "村庄"
  },
  {
    "code": "5u",
    "id": "villageThatched00",
    "file": "villageThatched00.png",
    "name": "茅草村00",
    "group": "村庄"
  },
  {
    "code": "5v",
    "id": "villageThatched01",
    "file": "villageThatched01.png",
    "name": "茅草村01",
    "group": "村庄"
  },
  {
    "code": "5w",
    "id": "villageThatched02",
    "file": "villageThatched02.png",
    "name": "茅草村02",
    "group": "村庄"
  },
  {
    "code": "5x",
    "id": "villageThatched03",
    "file": "villageThatched03.png",
    "name": "茅草村03",
    "group": "村庄"
  },
  {
    "code": "5y",
    "id": "villageWood00",
    "file": "villageWood00.png",
    "name": "木屋村00",
    "group": "村庄"
  },
  {
    "code": "5z",
    "id": "villageWood01",
    "file": "villageWood01.png",
    "name": "木屋村01",
    "group": "村庄"
  },
  {
    "code": "60",
    "id": "villageWood02",
    "file": "villageWood02.png",
    "name": "木屋村02",
    "group": "村庄"
  },
  {
    "code": "61",
    "id": "villageWood03",
    "file": "villageWood03.png",
    "name": "木屋村03",
    "group": "村庄"
  },
  {
    "code": "62",
    "id": "volcanoCave",
    "file": "volcanoCave.png",
    "name": "火山洞",
    "group": "奇观"
  },
  {
    "code": "63",
    "id": "walledCity",
    "file": "walledCity.png",
    "name": "城墙城",
    "group": "城堡"
  },
  {
    "code": "64",
    "id": "walledCityMossy",
    "file": "walledCityMossy.png",
    "name": "苔藓城",
    "group": "城堡"
  },
  {
    "code": "65",
    "id": "warehouse00",
    "file": "warehouse00.png",
    "name": "仓库00",
    "group": "工坊"
  },
  {
    "code": "66",
    "id": "well00",
    "file": "well00.png",
    "name": "水井00",
    "group": "农牧"
  },
  {
    "code": "67",
    "id": "well01",
    "file": "well01.png",
    "name": "水井01",
    "group": "农牧"
  },
  {
    "code": "68",
    "id": "well02",
    "file": "well02.png",
    "name": "水井02",
    "group": "农牧"
  },
  {
    "code": "69",
    "id": "well03",
    "file": "well03.png",
    "name": "水井03",
    "group": "农牧"
  },
  {
    "code": "6a",
    "id": "well04",
    "file": "well04.png",
    "name": "水井04",
    "group": "农牧"
  },
  {
    "code": "6b",
    "id": "well05",
    "file": "well05.png",
    "name": "水井05",
    "group": "农牧"
  },
  {
    "code": "6c",
    "id": "wellPig00",
    "file": "wellPig00.png",
    "name": "猪水井00",
    "group": "农牧"
  },
  {
    "code": "6d",
    "id": "windmill00",
    "file": "windmill00.png",
    "name": "风车00",
    "group": "农牧"
  },
  {
    "code": "6e",
    "id": "windmillFields00",
    "file": "windmillFields00.png",
    "name": "风车田00",
    "group": "农牧"
  },
  {
    "code": "6f",
    "id": "wizardTower00",
    "file": "wizardTower00.png",
    "name": "法师塔00",
    "group": "神庙"
  },
  {
    "code": "6g",
    "id": "wizardTowerDark00",
    "file": "wizardTowerDark00.png",
    "name": "暗黑法师塔00",
    "group": "神庙"
  },
  {
    "code": "6h",
    "id": "wizardTowerDark00B",
    "file": "wizardTowerDark00B.png",
    "name": "暗黑法师塔00B",
    "group": "神庙"
  },
  {
    "code": "6i",
    "id": "wizardTowerRuins00",
    "file": "wizardTowerRuins00.png",
    "name": "法师塔废墟00",
    "group": "神庙"
  }
]);

const byCode = new Map(DECOR_LIST.map((item) => [item.code, item]));
const images = new Map();
const imageTokens = new Map();
const pending = new Map();
let imageVersion = 0;
let assetStamp = 0;

/** 对局里农庄、市集、默认城标会用到，即使地图装饰层没涂这些图。 */
export const MATCH_DECOR_CODES = Object.freeze(['12', '3t', '4p', '0c']);

function decorSrc(file) {
  const src = `/assets/map/decor/${file}`;
  return assetStamp ? `${src}?v=${assetStamp}` : src;
}

export function decorImageVersion() {
  return imageVersion;
}

function putDecorImage(code, file) {
  const token = (imageTokens.get(code) || 0) + 1;
  imageTokens.set(code, token);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (imageTokens.get(code) !== token) return resolve(false);
      images.set(code, img);
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = decorSrc(file);
  });
}

/** 城池等级标志只从这三组里选。地图里没有单独的「城池」组，城池外观在村庄和城堡里。 */
export const LEVEL_MARKER_GROUPS = Object.freeze(['工坊', '村庄', '城堡']);

export function isLevelMarkerDecor(code) {
  const item = byCode.get(code);
  return Boolean(item && LEVEL_MARKER_GROUPS.includes(item.group));
}

/** 地图创建里可选的核心点标志，也是商城主城图标的货品。 */
export function levelMarkerCatalog() {
  return DECOR_LIST
    .filter((item) => LEVEL_MARKER_GROUPS.includes(item.group))
    .map((item) => ({
      code: item.code,
      name: item.name,
      group: item.group,
      file: item.file,
    }));
}

/**
 * 已创建的等级 → 核心点标志。空字符串表示这一级已创建、还没选装饰。
 * 组外装饰丢掉，不因此删掉这一级。
 */
export function normalizeLevelMarkers(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Array.isArray(raw)
    ? raw.map((item) => [item && item.level, item && (item.code || item.decor)])
    : Object.entries(raw);
  for (const [levelRaw, codeRaw] of entries) {
    const level = Math.floor(Number(levelRaw));
    if (level < 1 || level > 10) continue;
    const code = codeRaw == null ? '' : String(codeRaw);
    if (code && !isLevelMarkerDecor(code)) continue;
    out[String(level)] = isLevelMarkerDecor(code) ? code : '';
  }
  return out;
}

/** 没有创建过等级时，用城池上已有的等级补齐；1 级始终在。 */
export function ensureLevelMarkers(raw, cities) {
  const markers = normalizeLevelMarkers(raw);
  if (!Object.keys(markers).length) {
    const seeded = new Set();
    for (const city of Array.isArray(cities) ? cities : []) {
      const level = Math.floor(Number(city && city.level) || 0);
      if (level >= 1 && level <= 10) seeded.add(level);
    }
    if (!seeded.size) seeded.add(1);
    for (const level of seeded) markers[String(level)] = '';
  }
  if (!Object.prototype.hasOwnProperty.call(markers, '1')) markers['1'] = '';
  return markers;
}

export function createdLevelNumbers(markers) {
  const source = markers && typeof markers === 'object' ? markers : {};
  const levels = Object.keys(source)
    .map((key) => Math.floor(Number(key)))
    .filter((level) => level >= 1 && level <= 10);
  if (!levels.includes(1)) levels.push(1);
  return [...new Set(levels)].sort((a, b) => a - b);
}

/** 一级城/二级城没有单独选标志时，默认使用帕堡/堡垒。 */
export const DEFAULT_LEVEL_MARKER_CODES = Object.freeze({ 1: '4p', 2: '0c' });

export function levelMarkerCodeOf(markers, level) {
  const lv = Math.max(1, Math.min(10, Math.floor(Number(level) || 1)));
  const code = markers && typeof markers === 'object' ? markers[String(lv)] : '';
  if (isLevelMarkerDecor(code)) return code;
  return DEFAULT_LEVEL_MARKER_CODES[lv] || '';
}

export function decorOf(code) {
  return byCode.get(code) || null;
}

export function decorCodeAt(row, x) {
  if (!Number.isInteger(x) || x < 0) return DECOR_EMPTY;
  const code = String(row || '').slice(x * 2, x * 2 + 2);
  return byCode.has(code) ? code : DECOR_EMPTY;
}

export function normalizeDecorGrid(raw, width, height) {
  const grid = [];
  for (let y = 0; y < height; y++) {
    const src = String((raw && raw[y]) || '');
    let line = '';
    for (let x = 0; x < width; x++) {
      const code = src.slice(x * 2, x * 2 + 2);
      line += byCode.has(code) ? code : DECOR_EMPTY;
    }
    grid.push(line);
  }
  return grid;
}

function addDecorCode(codes, code) {
  const value = String(code || '');
  if (byCode.has(value)) codes.add(value);
}

/** 这张地图装饰层、等级标志，再加上调用方点名的装饰。 */
export function decorCodesNeededByMap(map, extraCodes = []) {
  const codes = new Set();
  const rows = Array.isArray(map && map.decor) ? map.decor : [];
  const height = Math.max(0, Math.floor(Number(map && map.height) || rows.length));
  const width = Math.max(0, Math.floor(Number(map && map.width) || 0));
  for (let y = 0; y < height; y += 1) {
    const row = String(rows[y] || '');
    const cols = width || Math.floor(row.length / 2);
    for (let x = 0; x < cols; x += 1) addDecorCode(codes, decorCodeAt(row, x));
  }
  const markers = map && map.levelMarkers;
  for (const level of createdLevelNumbers(markers)) {
    addDecorCode(codes, levelMarkerCodeOf(markers, level));
  }
  for (const code of extraCodes || []) addDecorCode(codes, code);
  return [...codes];
}

function ensureDecorImage(code) {
  if (images.has(code)) return Promise.resolve(true);
  if (pending.has(code)) return pending.get(code);
  const item = byCode.get(code);
  if (!item) return Promise.resolve(false);
  const job = putDecorImage(item.code, item.file).then((ok) => {
    pending.delete(code);
    if (ok) imageVersion += 1;
    return ok;
  });
  pending.set(code, job);
  return job;
}

export function loadDecorImages(codes) {
  if (typeof Image === 'undefined') return Promise.resolve();
  const list = Array.isArray(codes)
    ? [...new Set(codes.filter((code) => byCode.has(String(code || ''))))]
    : DECOR_LIST.map((item) => item.code);
  return Promise.all(list.map((code) => ensureDecorImage(code)));
}

/** 对局只加载当前地图用到的装饰，以及农庄、市集、城标和玩家主城图标。 */
export function loadMatchDecorImages(map, players = []) {
  const extra = [...MATCH_DECOR_CODES];
  for (const player of players || []) {
    if (player && player.cityIcon) extra.push(player.cityIcon);
  }
  return loadDecorImages(decorCodesNeededByMap(map, extra));
}

/** 素材文件被替换后重新读取这一张，后完成的旧请求不会盖掉新图。 */
export function reloadDecorImage(code) {
  const item = byCode.get(code);
  if (!item || typeof Image === 'undefined') return Promise.resolve(false);
  assetStamp = Date.now();
  pending.delete(code);
  images.delete(code);
  return ensureDecorImage(item.code);
}

export function decorImage(code) {
  return images.get(code) || null;
}

/** 等级标志：装饰画在核心格上，底边靠近格子下沿，不写入装饰层。 */
export function drawLevelMarkerSprite(ctx, img, cx, cy, radius) {
  if (!img || !img.width || !radius) return false;
  const maxW = SQRT3 * radius * 1.2;
  const maxH = radius * 2.15;
  const scale = Math.min(maxW / img.width, maxH / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.save();
  ctx.shadowColor = 'rgba(4, 10, 11, 0.85)';
  ctx.shadowBlur = Math.max(2, radius * 0.28);
  ctx.shadowOffsetY = Math.max(1, radius * 0.08);
  ctx.drawImage(img, cx - dw / 2, cy + radius * 0.72 - dh, dw, dh);
  ctx.restore();
  return true;
}

/** 装饰底边落在格子下沿附近，按格子大小缩放，不改地形贴图。 */
export function drawDecorSprite(ctx, img, cx, cy, radius, code) {
  if (!img || !img.width) return;
  const item = code ? decorOf(code) : null;
  const file = item ? item.file : '';
  let size = 1;
  let dy = 0.62;
  if (file === 'civ6Farm.png' || file === 'civ6TerraceFarm.png') {
    size = 0.62;
    dy = 0.5;
  } else if (file === 'civ6Pasture.png') {
    size = 0.65;
    dy = 0.5;
  } else if (file === 'civ6Plantation.png') {
    size = 0.55;
    dy = 0.45;
  } else if (file === 'marketplace00.png') {
    size = 0.52;
    dy = 0.48;
  }
  const maxW = SQRT3 * radius * 1.35 * size;
  const maxH = radius * 2.6 * size;
  const scale = Math.min(maxW / img.width, maxH / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, cx - dw / 2, cy + radius * dy - dh, dw, dh);
}
