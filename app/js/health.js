/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 衣橱健康度（v0.8.0 · P2-2）
 * 四项本地轻指标：衣橱利用率 / 闲置率 / 重复度 / 洗护及时率，每项附一句可执行建议。
 * 口径与年报、提醒中心一致：只算在藏（inItems()），闲置不含换季箱。
 * ========================================================================== */
'use strict';

const HEALTH_RECENT_DAYS = 90;

// 洗护拖延：待洗超过 7 天，或送洗已过预计取回日（健康度与展墙「洗护拖延」快速筛选共用口径）
function careDelayedOf(it) {
  if (!it) return false;
  const ws = washStateOf(it);
  if (ws === 'toWash') return !!(it.washSince && daysSince(it.washSince) > 7);
  if (ws === 'atCleaner') return !!(it.washDue && daysSince(it.washDue) > 0);
  return false;
}

// 颜色名 → 色系（与色彩缺口分析共用 COLOR_FAMILIES；匹配不到归入「其他」）
function healthColorFamily(color) {
  const c = String(color || '');
  for (const f of COLOR_FAMILIES) {
    if (f.re.test(c)) return f.key.replace(/\s*\/\s*/g, '·');
  }
  return '其他';
}

// 传入在藏藏品（inItems()）。空库 / 全出藏时返回安全的零值与提示，不抛错。
function wardrobeHealth(list) {
  // 草稿藏品尚未补图，不纳入健康度口径（补图转正后自动计入）
  const items = Array.isArray(list) ? list.filter(i => i && !isDraftItem(i)) : [];
  const total = items.length;
  if (!total) {
    return {
      total: 0,
      util: { pct: 0, recent: 0, count: 0, advice: '暂无在藏藏品，入藏第一件后这里会开始记录利用率。' },
      idle: { pct: 0, count: 0, advice: '暂无在藏藏品。' },
      dup: { pct: 0, count: 0, groups: 0, top: null, advice: '暂无在藏藏品。' },
      care: { pct: 100, delayed: 0, advice: '暂无在藏藏品。' }
    };
  }
  const pct = n => Math.round((n / total) * 100);

  // 1. 衣橱利用率：近 90 天穿过（按 lastFull）的在藏占比
  const recent = items.filter(i => i.lastFull && daysSince(i.lastFull) <= HEALTH_RECENT_DAYS);
  const stale = items
    .filter(i => !(i.lastFull && daysSince(i.lastFull) <= HEALTH_RECENT_DAYS))
    .sort((a, b) => {
      const da = a.lastFull ? daysSince(a.lastFull) : 1e9;
      const db = b.lastFull ? daysSince(b.lastFull) : 1e9;
      return (db - da) || ((b.wears || 0) - (a.wears || 0)) || ((a.no || 0) - (b.no || 0));
    });
  const staleNames = stale.slice(0, 2).map(i => `「${i.name}」`).join('、');
  const utilAdvice = stale.length
    ? `近 ${HEALTH_RECENT_DAYS} 天有 ${stale.length} 件没出过门，先把 ${staleNames}${stale.length > 2 ? ' 等' : ''} 排进本周计划。`
    : `在藏的每一件近 ${HEALTH_RECENT_DAYS} 天都出过门，流转得很好。`;

  // 2. 闲置率：闲置判定与提醒中心一致（≥90 天未穿且非换季箱）
  const idleList = items.filter(i => idleStateOf(i));
  const idleNames = idleList
    .slice()
    .sort((a, b) => idleStateOf(b).days - idleStateOf(a).days)
    .slice(0, 2)
    .map(i => `「${i.name}」`)
    .join('、');
  const idleAdvice = idleList.length
    ? `${idleList.length} 件闲置超 ${IDLE_DAYS} 天（${idleNames}${idleList.length > 2 ? ' 等' : ''}）：下次换季前穿一次，再决定去留。`
    : `没有闲置超过 ${IDLE_DAYS} 天的藏品，每一件都在被穿着。`;

  // 3. 重复度：同类别 + 同色系 ≥ 3 件记为重复组，统计组内件数占比
  const groupMap = new Map();
  items.forEach(i => {
    const cat = i.cat || '其他';
    const family = healthColorFamily(i.color);
    const key = cat + '|' + family;
    if (!groupMap.has(key)) groupMap.set(key, { cat, family, n: 0 });
    groupMap.get(key).n += 1;
  });
  const groups = [...groupMap.values()].sort((a, b) => (b.n - a.n) || String(a.cat).localeCompare(String(b.cat)) || String(a.family).localeCompare(String(b.family)));
  const dupGroups = groups.filter(g => g.n >= 3);
  const dupCount = dupGroups.reduce((s, g) => s + g.n, 0);
  const top = dupGroups[0] || null;
  const dupAdvice = top
    ? `「${top.cat} · ${top.family}」已有 ${top.n} 件${dupGroups.length > 1 ? `，另有 ${dupGroups.length - 1} 组 3 件以上` : ''}；再买同类别同色系前先想想重复度。`
    : '没有「同类别 + 同色系」3 件以上的重复组，结构清爽。';

  // 4. 洗护及时率：待洗超过 7 天、送洗已过预计取回日 记为拖延
  const delayed = items.filter(careDelayedOf);
  const delayedNames = delayed.slice(0, 2).map(i => `「${i.name}」`).join('、');
  const careAdvice = delayed.length
    ? `${delayed.length} 件洗护拖延（${delayedNames}${delayed.length > 2 ? ' 等' : ''}）：尽快送洗或取回，别让衣物等太久。`
    : '洗护都跟得上，没有待洗超 7 天或逾期未取的衣物。';

  return {
    total,
    util: { pct: pct(recent.length), recent: recent.length, count: stale.length, advice: utilAdvice },
    idle: { pct: pct(idleList.length), count: idleList.length, advice: idleAdvice },
    dup: { pct: pct(dupCount), count: dupCount, groups: dupGroups.length, top: top ? { cat: top.cat, family: top.family, n: top.n } : null, advice: dupAdvice },
    care: { pct: Math.round(((total - delayed.length) / total) * 100), delayed: delayed.length, advice: careAdvice }
  };
}
