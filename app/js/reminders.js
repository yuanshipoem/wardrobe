/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 提醒中心（闲置 ≥ 90 天 / 送洗到期 / 待洗未送）
 * 提醒基于在藏藏品实时计算；「忽略」写入 settings.reminders.dismissed，
 * 键里带触发日期（如上次穿着日 / 取回日），条件变化后会自动重新出现。
 * 各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

const remindersModal = $('#remindersModal'), remindersBodyEl = $('#remindersBody');
const openRemindersBtn = $('#openReminders'), bellBadgeEl = $('#bellBadge');
const REMINDER_WASH_STALE_DAYS = 7;   // 待洗满 7 天在文案里升级为「已搁置 N 天」
const REMINDER_DUE_WINDOW = 3;        // 送洗预计取回日前后 3 天进入提醒

const REMINDER_TAG = { overdue: '逾', due: '取', wash: '洗', season: '换', idle: '闲' };
const REMINDER_ORDER = { overdue: 0, due: 1, wash: 2, season: 3, idle: 4 };

// v0.8 P2-2 换季提醒：按月份判断「当季不穿但还留在展区」的单品（换季箱里的不再提示）。
// 冬季（12–2 月）只提示「春秋」单品；夏季（6–8 月）提示「秋冬」与「春秋」；春季与秋季不打扰。
function seasonWindowOf(d) {
  const dt = d instanceof Date && !isNaN(d.getTime()) ? d : new Date();
  const m = dt.getMonth() + 1, y = dt.getFullYear();
  if (m >= 6 && m <= 8) return { key: `summer-${y}`, label: '盛夏', out: ['秋冬', '春秋'] };
  if (m === 12 || m <= 2) return { key: `winter-${m <= 2 ? y - 1 : y}`, label: '寒冬', out: ['春秋'] };
  return null;
}
function seasonalBoxCandidates(list, d) {
  const win = seasonWindowOf(d);
  if (!win) return { win: null, items: [] };
  const items = (Array.isArray(list) ? list : []).filter(it => it && !isOut(it) && !isSeasonalRoom(it.room) && win.out.includes(it.seasons));
  return { win, items };
}

function reminderDismissedMap() {
  if (!db.settings.reminders || typeof db.settings.reminders !== 'object') db.settings.reminders = {};
  if (!db.settings.reminders.dismissed || typeof db.settings.reminders.dismissed !== 'object') db.settings.reminders.dismissed = {};
  return db.settings.reminders.dismissed;
}

// 返回当前所有未忽略的提醒（按紧急程度排序）
function buildReminders() {
  const out = [];
  if (!db) return out;
  const dismissed = reminderDismissedMap();
  const list = inItems();
  const mmdd = iso => String(iso || '').slice(5);

  list.forEach(it => {
    const st = washStateOf(it);
    if (st === 'atCleaner' && it.washDue) {
      const due = String(it.washDue);
      const left = -daysSince(due); // >0 还剩几天，0 当天，<0 已逾期
      if (left <= REMINDER_DUE_WINDOW) {
        const key = `cleaner:${it.id}:${due}`;
        if (!dismissed[key]) {
          const late = Math.max(0, -left);
          out.push({
            key, kind: left < 0 ? 'overdue' : 'due', itemId: it.id, days: late, action: 'care', actionLabel: '去洗护',
            title: left < 0 ? '送洗已过预计取回日' : '送洗即将到期',
            text: left < 0
              ? `「${it.name}」应于 ${mmdd(due)} 取回，已过 ${late} 天`
              : left === 0 ? `「${it.name}」预计今天（${mmdd(due)}）取回` : `「${it.name}」预计 ${mmdd(due)} 取回，还有 ${left} 天`
          });
        }
      }
    }
    if (st === 'toWash') {
      const key = `wash:${it.id}`;
      if (!dismissed[key]) {
        const since = it.washSince ? String(it.washSince) : '';
        const held = since ? daysSince(since) : null;
        const stale = held != null && held >= REMINDER_WASH_STALE_DAYS;
        out.push({
          key, kind: 'wash', itemId: it.id, days: held == null ? 0 : held, action: 'care', actionLabel: '去洗护',
          title: stale ? `待洗已搁置 ${held} 天` : '待洗未送',
          text: since
            ? `「${it.name}」自 ${mmdd(since)} 起待洗，还没标记送洗`
            : `「${it.name}」已加入待洗清单，送去洗护后记一下送洗日`
        });
      }
    }
  });

  // 换季整理（v0.8 P2-2）：过季单品还在展区 → 提示收进换季箱；近 45 天穿过且未送洗 → 建议先送洗再收纳
  const season = seasonalBoxCandidates(list, NOW);
  if (season.win) {
    season.items.forEach(it => {
      const key = `season:${it.id}:${season.win.key}`;
      if (dismissed[key]) return;
      const lastWorn = it.lastFull ? daysSince(it.lastFull) : Infinity;
      const needWash = washStateOf(it) === 'clean' && (it.wears || 0) > 0 && lastWorn <= 45;
      out.push({
        key, kind: 'season', itemId: it.id, days: 0,
        action: needWash ? 'care' : 'item', actionLabel: needWash ? '去送洗' : '看看这件',
        title: `换季整理 · 该收进${seasonalRoomName()}`,
        text: `「${it.name}」是${it.seasons}单品，${season.win.label}已不是它的季节${needWash ? `；本季穿过且尚未送洗（最近 ${shortDate(it.lastFull)}），建议先送洗再收纳` : ''}，可收进${seasonalRoomName()}。`
      });
    });
  }

  list.forEach(it => {
    const s = idleStateOf(it);
    if (!s) return;
    const key = `idle:${it.id}:${s.sinceIso}`;
    if (dismissed[key]) return;
    out.push({
      key, kind: 'idle', itemId: it.id, days: s.days, action: 'item', actionLabel: '看看这件',
      title: s.never ? `入藏 ${s.days} 天未穿` : `已 ${s.days} 天未穿`,
      text: s.never
        ? `「${it.name}」入藏至今还没穿过${it.room ? ` · ${it.room}` : ''}`
        : `「${it.name}」上次穿着 ${String(s.sinceIso).slice(5)}，至今 ${s.days} 天`
    });
  });

  return out.sort((a, b) => (REMINDER_ORDER[a.kind] - REMINDER_ORDER[b.kind]) || (b.days - a.days) || String(a.itemId).localeCompare(String(b.itemId)));
}

function renderReminderBadge() {
  if (!db) return;
  const n = buildReminders().length;
  if (bellBadgeEl) {
    bellBadgeEl.textContent = n > 9 ? '9+' : String(n);
    bellBadgeEl.hidden = n === 0;
  }
  if (openRemindersBtn) {
    openRemindersBtn.setAttribute('aria-label', n ? `提醒（${n} 条待处理）` : '提醒（无待办）');
    openRemindersBtn.title = n ? `提醒 · ${n} 条待处理` : '提醒 · 暂无待办';
  }
}

function reminderRowHtml(r) {
  return `<div class="rem-row rem-${esc(r.kind)}">
    <span class="rem-tag" aria-hidden="true">${esc(REMINDER_TAG[r.kind] || '·')}</span>
    <div class="rem-main"><b>${esc(r.title)}</b><p>${esc(r.text)}</p></div>
    <button type="button" class="btn-line rem-go" data-rem-go="${esc(r.key)}">${esc(r.actionLabel)}</button>
    <button type="button" class="rem-x" data-rem-dismiss="${esc(r.key)}" aria-label="忽略这条提醒" title="忽略 · 条件变化后会重新提示">×</button>
  </div>`;
}

function renderReminders() {
  renderReminderBadge();
  if (!remindersBodyEl) return;
  const list = db ? buildReminders() : [];
  if (!list.length) {
    remindersBodyEl.innerHTML = `<div class="empty rem-empty"><div class="zero">0</div><h3>没有需要操心的。</h3><p>闲置满 90 天、送洗到期或逾期、待洗未送的在藏藏品会出现在这里；${esc(seasonalRoomName())}里的衣物不计入闲置。</p></div>`;
    return;
  }
  const count = k => list.filter(x => x.kind === k).length;
  const bits = [];
  if (count('overdue')) bits.push(`送洗逾期 <b>${count('overdue')}</b> 件`);
  if (count('due')) bits.push(`即将取回 <b>${count('due')}</b> 件`);
  if (count('wash')) bits.push(`待洗 <b>${count('wash')}</b> 件`);
  if (count('season')) bits.push(`换季整理 <b>${count('season')}</b> 件`);
  if (count('idle')) bits.push(`闲置 <b>${count('idle')}</b> 件`);
  remindersBodyEl.innerHTML = `
    <div class="rem-head">
      <div class="rem-head-copy">
        <h3>待处理 <span>${list.length}</span> 条</h3>
        <p>${bits.join(' · ')}。点「忽略」可暂时收起，上次穿着日或取回日变化后会重新提示。</p>
      </div>
      <button type="button" class="btn-line" id="remDismissAll" data-rem-dismiss-all>全部忽略</button>
    </div>
    <div class="rem-list">${list.map(reminderRowHtml).join('')}</div>`;
}

function openReminders() {
  renderReminders();
  openModal(remindersModal);
}

function dismissReminder(key) {
  if (!db || !key) return;
  const dismissed = reminderDismissedMap();
  dismissed[key] = TODAY_ISO;
  saveDb();
  renderReminders();
  toast('已忽略这条提醒 · 条件变化后会重新提示');
}

function dismissAllReminders() {
  const list = buildReminders();
  if (!list.length) return;
  const dismissed = reminderDismissedMap();
  list.forEach(r => { dismissed[r.key] = TODAY_ISO; });
  saveDb();
  renderReminders();
  toast(`已忽略全部 <b>${list.length}</b> 条提醒`);
}

// 从提醒跳到对应位置：洗护 → 档案馆洗护分区；闲置 → 展厅选中该藏品
function goReminder(key) {
  const r = buildReminders().find(x => x.key === key);
  if (!r) { renderReminders(); return; }
  closeModal(remindersModal);
  if (r.action === 'care') {
    archState.tab = 'care';
    openArchive();
    return;
  }
  const it = getItem(r.itemId);
  if (!it || isOut(it)) { renderReminderBadge(); return; }
  if (isFiltering()) clearFilters();
  selectItem(it.id);
  scrollToCollection();
  setNavActive('hall');
}

if (openRemindersBtn) openRemindersBtn.addEventListener('click', openReminders);
if (remindersBodyEl) {
  remindersBodyEl.addEventListener('click', e => {
    const dis = e.target.closest('[data-rem-dismiss]');
    if (dis) { dismissReminder(dis.dataset.remDismiss); return; }
    if (e.target.closest('[data-rem-dismiss-all]')) { dismissAllReminders(); return; }
    const go = e.target.closest('[data-rem-go]');
    if (go) goReminder(go.dataset.remGo);
  });
}
