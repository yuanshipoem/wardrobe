/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 环境信息与天气
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 7. 流动的环境信息 ================= */
const COND_OPTIONS = ['晴', '多云', '阴', '小雨', '中雨', '大雨', '雷阵雨', '雪'];
// WMO 天气码 → 界面词表（与 Rust 端 wmo_condition 保持一致）
function wmoCondition(code) {
  const c = Number(code);
  if (c === 0) return '晴';
  if (c === 1 || c === 2) return '多云';
  if ([3, 45, 48].includes(c)) return '阴';
  if ([51, 53, 55, 56, 57, 61, 66, 80].includes(c)) return '小雨';
  if ([63, 81].includes(c)) return '中雨';
  if ([65, 67, 82].includes(c)) return '大雨';
  if ([71, 73, 75, 77, 85, 86].includes(c)) return '雪';
  if ([95, 96, 99].includes(c)) return '雷阵雨';
  return '阴';
}
function ambientSummary(t) {
  const v = Number(t) || 0;
  if (v >= 28) return '适合：真丝 · 亚麻 · 凉鞋';
  if (v >= 23) return '适合：棉麻衬衫 · 薄长裤 · 乐福鞋';
  if (v >= 18) return '适合：针织开衫 · 风衣 · 单鞋';
  if (v >= 13) return '适合：西装 · 针织 · 短靴';
  if (v >= 8) return '适合：羊毛 · 羊绒 · 短靴';
  if (v >= 3) return '适合：大衣 · 高领 · 围巾';
  return '适合：羽绒 · 羊绒叠穿 · 长靴';
}
function renderAmbient() {
  const s = db.settings;
  $('#headWeather').innerHTML = `${esc(s.city)} <b>${s.temperature}°</b> ${esc(s.condition)}`;
  $('#weatherTemp').innerHTML = `${pad(s.temperature)}<span class="deg">°</span>`;
  $('#weatherCond').textContent = `${s.condition} · 体感 ${s.feelsLike}°`;
  $('#weatherWhere').textContent = `${s.city} / ${WEEKDAYS[NOW.getDay()]} / ${TODAY_SHORT}`;
  $('#weatherSummary').textContent = s.summary || '';
  $('#heroDate').textContent = `${THIS_YEAR}.${TODAY_SHORT} — 第 ${pad(weekNumber(NOW))} 周`;
  $('#footLeft').textContent = `衣橱 · 私人衣帽间 / MAISON WARDROBE — ${THIS_YEAR} 冬 · 第 ${pad(weekNumber(NOW))} 周`;
  $('#archSub').textContent = `Archive · ${THIS_YEAR}`;
}

/* ================= 7b. 版本号与天气自动拉取 ================= */
function applyVersion() {
  const v = String(state.appVersion || '0.10.0').replace(/^v/, '');
  const fv = $('#footVer'), av = $('#aboutVer');
  if (fv) fv.textContent = `· v${v}`;
  if (av) av.textContent = `v${v} · Tauri 2`;
  const setBtn = $('#openSettings');
  if (setBtn) setBtn.title = `设置 · v${v}`;
}

let weatherFetching = false;
async function refreshWeather(city, opts) {
  opts = opts || {};
  if (weatherFetching) return null;
  weatherFetching = true;
  try {
    const w = await api.fetchWeather(city);
    if (!w) throw new Error('天气服务未返回数据');
    const s = db.settings;
    s.city = w.city || city;
    s.temperature = Math.round(w.temperature);
    s.feelsLike = Math.round(w.feelsLike);
    s.condition = w.condition || '阴';
    s.summary = ambientSummary(s.temperature);
    s.weatherSource = w.source || '自动获取';
    s.weatherAt = new Date().toISOString();
    // v0.7.5：保存 7 天预报表（日期 / 最低 / 最高 / 降水概率 / 天气），供一周穿搭计划使用
    s.forecast = Array.isArray(w.forecast) ? w.forecast.slice(0, 7) : [];
    saveDb();
    renderAmbient();
    if (typeof renderPlannerIfOpen === 'function') renderPlannerIfOpen();
    if (opts.silent !== true) {
      renderHero(false);
      if (opts.fromSettings) {
        syncWeatherFields();
        toast(`已获取 <b>${esc(s.city)}</b> · ${s.temperature}° ${esc(s.condition)} · 体感 ${s.feelsLike}°`);
      } else {
        toast(`天气已更新 · <b>${esc(s.city)}</b> ${s.temperature}° ${esc(s.condition)}`);
      }
    }
    return w;
  } catch (err) {
    if (opts.silent !== true) {
      toast('天气获取失败：' + esc(String(err && err.message ? err.message : err)) + '（可手动填写）');
    }
    return null;
  } finally {
    weatherFetching = false;
  }
}
