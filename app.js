'use strict';

// ===== Настройки =====
const WAQI_TOKEN = '3ff42a7b6db49397137d61d19d998023184159fd';
const WAQI_BOUNDS = '42.75,74.45,43.00,74.75';
const STORAGE_KEY = 'esiya_state_v1';
const FILL_SECONDS = 15;            // демо: в реальности фильтр заполняется неделями
const FILTER_GRAMS = 450;
const REWARD = { coins: 500, xp: 150 };
const STATION_XP = 10;
const RANK_XP = [0, 200, 500, 1000, 2000];   // пороги XP для rank_0 … rank_4
const COLLECTION_POINT = [42.875, 74.60];
const BONUSES = [
    { id: 'coffee', icon: 'coffee', cost: 150 },
    { id: 'carwash', icon: 'drop', cost: 300 },
    { id: 'fuel', icon: 'fuel', cost: 500 },
];
const DEMO_LEADERS = [
    { name: 'Айгерим', xp: 2450, filters: 16 },
    { name: 'Нурлан', xp: 1820, filters: 12 },
    { name: 'Бакыт', xp: 1340, filters: 9 },
    { name: 'Динара', xp: 980, filters: 7 },
    { name: 'Эрмек', xp: 760, filters: 5 },
    { name: 'Асель', xp: 540, filters: 4 },
    { name: 'Тимур', xp: 410, filters: 3 },
    { name: 'Жылдыз', xp: 260, filters: 2 },
    { name: 'Азамат', xp: 150, filters: 1 },
];

// Подложки карты по порядку. CARTO теперь требует ключ, а OSM блокирует запросы без Referer
// (например, когда файл открыт двойным кликом), поэтому основная — Esri, OSM — запасная.
const BASE_LAYERS = [
    {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        options: { maxZoom: 19, attribution: 'Tiles &copy; Esri' }
    },
    {
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        options: { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }
    }
];

// Уровни AQI: color — заливка, dark — тёмный оттенок для текста и обводки на светлом фоне.
const AQI_LEVELS = [
    { max: 50, key: 'good', range: '0–50', color: '#00e400', dark: '#1e8449' },
    { max: 100, key: 'moderate', range: '51–100', color: '#ffff00', dark: '#b7950b' },
    { max: 150, key: 'usg', range: '101–150', color: '#ff7e00', dark: '#d35400' },
    { max: 200, key: 'unhealthy', range: '151–200', color: '#ff0000', dark: '#c0392b' },
    { max: Infinity, key: 'very', range: '201+', color: '#7e0023', dark: '#7e0023' },
];
const NO_DATA = { key: 'nodata', color: '#bdc3c7', dark: '#7f8c8d' };

// ===== Состояние (сохраняется в localStorage) =====
function defaultState() {
    return {
        loggedIn: false,
        name: '',
        xp: 120,
        coins: 350,
        coinsEarned: 0,
        deliveries: [],        // [{ id, date, grams }]
        coupons: [],           // [{ id, code, date }]
        stationRewards: {},    // { uid: 'YYYY-M-D' } — XP за станцию раз в день
        filterInstalledAt: null,
    };
}

function loadState() {
    try {
        return { ...defaultState(), ...JSON.parse(localStorage.getItem(STORAGE_KEY)) };
    } catch {
        return defaultState();
    }
}

let state = loadState();
function save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }

// ===== Переводы =====
let lang = localStorage.getItem('lang') || (navigator.language || '').toLowerCase().slice(0, 2);
if (!I18N[lang]) lang = 'ru';

function t(key, params) {
    let s = (I18N[lang] && I18N[lang][key]) ?? I18N.ru[key] ?? key;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, v);
    return s;
}

function setLang(code) {
    lang = code;
    localStorage.setItem('lang', code);
    applyTranslations();
}

function applyTranslations() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    document.querySelectorAll('.lang-switch').forEach(box => {
        box.innerHTML = Object.keys(I18N).map(code =>
            `<button type="button" data-lang="${code}" aria-pressed="${code === lang}">${I18N[code].label}</button>`
        ).join('');
    });
    if (state.loggedIn) renderAll();
}

// ===== Вспомогательные =====
const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const locale = () => ({ ru: 'ru-RU', ky: 'ky-KG', tr: 'tr-TR' }[lang] || 'ru-RU');
const fmtNum = n => Number(n).toLocaleString(locale());
const fmtKg = g => (g / 1000).toLocaleString(locale(), { maximumFractionDigits: 2 });
const fmtDate = ts => new Date(ts).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const initial = name => (String(name).trim()[0] || '?').toLocaleUpperCase();
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const aqiLevel = aqi => (aqi === null ? NO_DATA : AQI_LEVELS.find(l => aqi <= l.max));
const aqiTextOn = aqi => (aqi !== null && aqi > 150 ? '#fff' : '#1f2937');

// ===== Уведомления =====
const TOAST_ICONS = { success: 'check', error: 'x', warn: 'alert', info: 'info' };
function toast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.innerHTML = `${icon(TOAST_ICONS[type])}<span>${esc(message)}</span>`;
    const box = $('#toasts');
    while (box.children.length >= 3) box.firstElementChild.remove(); // не больше трёх одновременно
    box.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    }, 2800);
}

// ===== XP и уровни =====
function rankIndex(xp) {
    let idx = 0;
    RANK_XP.forEach((min, i) => { if (xp >= min) idx = i; });
    return idx;
}

function addXP(amount) {
    const before = rankIndex(state.xp);
    state.xp += amount;
    save();
    renderHeader();
    const after = rankIndex(state.xp);
    if (after > before) toast(t('rank_up', { rank: t('rank_' + after) }), 'success');
}

function renderHeader() {
    const r = rankIndex(state.xp);
    const next = RANK_XP[r + 1];
    $('#h-name').textContent = state.name;
    $('#h-rank').textContent = t('rank_' + r);
    $('#h-coins').textContent = fmtNum(state.coins);
    $('#h-coins-pill').setAttribute('aria-label', `${t('coins_label')}: ${state.coins}`);

    let pct = 100;
    let text = `${fmtNum(state.xp)} XP · ${t('max_rank')}`;
    if (next !== undefined) {
        pct = Math.round((state.xp - RANK_XP[r]) / (next - RANK_XP[r]) * 100);
        text = `${fmtNum(state.xp)} XP · ${t('xp_to_next', { n: fmtNum(next - state.xp), rank: t('rank_' + (r + 1)) })}`;
    }
    $('#h-xpfill').style.width = pct + '%';
    $('#h-xpbar').setAttribute('aria-valuenow', pct);
    $('#h-xptext').textContent = text;
}

// ===== Карта =====
let map = null;
let baseLayer = null;
let selectedStation = null;

function addBaseLayer(index) {
    if (baseLayer) map.removeLayer(baseLayer);
    const cfg = BASE_LAYERS[index];
    baseLayer = L.tileLayer(cfg.url, cfg.options).addTo(map);
    let errors = 0;
    // Если подложка не грузится, переключаемся на следующую.
    baseLayer.on('tileerror', () => {
        if (++errors === 3 && index + 1 < BASE_LAYERS.length) addBaseLayer(index + 1);
    });
}

function initMap() {
    if (map) return;
    map = L.map('map').setView(COLLECTION_POINT, 12);
    addBaseLayer(0);

    L.marker(COLLECTION_POINT, {
        icon: L.divIcon({ className: 'map-icon', html: `<div class="logo point-marker">${icon('drop')}</div>`, iconSize: [36, 36], iconAnchor: [18, 18] }),
        zIndexOffset: 1000,
    }).addTo(map).bindPopup(() => `<b>${esc(t('point_title'))}</b><br>${esc(t('point_addr'))}`);

    fetchStations();
}

async function fetchStations() {
    const points = [COLLECTION_POINT];
    try {
        const res = await fetch(`https://api.waqi.info/v2/map/bounds?latlng=${WAQI_BOUNDS}&token=${WAQI_TOKEN}`);
        const json = await res.json();
        if (json.status !== 'ok') throw new Error(String(json.data));

        json.data.forEach(s => {
            const parsed = parseInt(s.aqi, 10);
            const st = { uid: s.uid, name: s.station.name, lat: s.lat, lon: s.lon, aqi: Number.isNaN(parsed) ? null : parsed };
            const lvl = aqiLevel(st.aqi);
            L.marker([st.lat, st.lon], {
                title: st.name,
                icon: L.divIcon({
                    className: 'map-icon',
                    html: `<div class="aqi-marker" style="background:${lvl.color};border-color:${lvl.dark};color:${aqiTextOn(st.aqi)}">${st.aqi ?? '–'}</div>`,
                    iconSize: [34, 34], iconAnchor: [17, 17],
                }),
            }).addTo(map).on('click', () => selectStation(st));
            points.push([st.lat, st.lon]);
        });
    } catch (e) {
        console.warn(e);
        toast(t('stations_error'), 'error');
    }
    // Показываем все станции и пункт приёма сразу.
    map.fitBounds(points, { padding: [30, 30], maxZoom: 14 });
}

function selectStation(st) {
    // Прогноз примерный (±20% от текущего значения), как и в исходной версии.
    const forecast = Array.from({ length: 5 }, () =>
        st.aqi === null ? null : Math.round(st.aqi * (0.8 + Math.random() * 0.4)));
    selectedStation = { ...st, forecast };
    renderStation();
    rewardStation(st);
    $('#station-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function rewardStation(st) {
    const today = todayKey();
    if (state.stationRewards[st.uid] === today) {
        toast(t('xp_station_done'), 'info');
        return;
    }
    // Храним только сегодняшние отметки.
    state.stationRewards = Object.fromEntries(Object.entries(state.stationRewards).filter(([, d]) => d === today));
    state.stationRewards[st.uid] = today;
    addXP(STATION_XP);
    toast(t('xp_station'), 'success');
}

function renderStation() {
    const panel = $('#station-panel');
    const st = selectedStation;
    if (!st) {
        panel.style.borderLeftColor = '';
        panel.innerHTML = `<p class="station-hint">${icon('pin')}<span>${esc(t('station_hint'))}</span></p>`;
        return;
    }
    const lvl = aqiLevel(st.aqi);
    panel.style.borderLeftColor = lvl.color;
    panel.innerHTML = `
        <div class="row-between">
            <h3 class="station-name">${esc(st.name)}</h3>
            <div class="aqi-badge" style="background:${lvl.color};color:${aqiTextOn(st.aqi)}">${st.aqi ?? '–'}<small>AQI</small></div>
        </div>
        <div class="level-label" style="color:${lvl.dark}">${esc(t('lvl_' + lvl.key))}</div>
        <p class="advice">${icon('info', 'ic ic-sm')}<span>${esc(t('advice_' + lvl.key))}</span></p>
        <div class="muted small">${esc(t('forecast_label'))}</div>
        <div class="forecast-grid">
            ${st.forecast.map((v, i) => {
                const l = aqiLevel(v);
                return `<div class="forecast-item" style="border-top-color:${l.color}">
                    <div class="forecast-h">+${(i + 1) * 3} ${esc(t('hours'))}</div>
                    <div class="forecast-value" style="color:${l.dark}">${v ?? '–'}</div>
                </div>`;
            }).join('')}
        </div>`;
}

function renderLegend() {
    $('#legend').innerHTML =
        AQI_LEVELS.map(l => `
            <div class="legend-item">
                <span class="legend-dot" style="background:${l.color};border-color:${l.dark}"></span>
                <span><b>${l.range}</b> ${esc(t('lvl_' + l.key))}</span>
            </div>`).join('') +
        `<div class="legend-item"><span class="logo legend-point">${icon('drop')}</span><span>${esc(t('legend_point'))}</span></div>`;
}

// ===== Гараж и фильтр =====
function filterInfo() {
    if (!state.filterInstalledAt) return { stage: 'none', grams: 0, left: 0 };
    const sec = (Date.now() - state.filterInstalledAt) / 1000;
    if (sec >= FILL_SECONDS) return { stage: 'full', grams: FILTER_GRAMS, left: 0 };
    return { stage: 'collecting', grams: Math.round(sec / FILL_SECONDS * FILTER_GRAMS), left: Math.ceil(FILL_SECONDS - sec) };
}

let lastStage = null;
function renderFilter() {
    const f = filterInfo();
    const fill = $('#filter-fill');
    fill.style.width = (f.grams / FILTER_GRAMS * 100) + '%';
    fill.classList.toggle('full', f.stage === 'full');
    $('#filter-progress').setAttribute('aria-valuenow', f.grams);
    $('#filter-grams').textContent = `${f.grams} / ${FILTER_GRAMS} ${t('unit_g')}`;

    const status = $('#filter-status');
    const sub = $('#filter-sub');
    const btn = $('#filter-btn');
    status.className = 'filter-status status-' + f.stage;

    if (f.stage === 'none') {
        status.textContent = t('filter_none');
        sub.textContent = t('filter_none_hint');
        btn.textContent = t('filter_install');
        btn.disabled = false;
    } else if (f.stage === 'collecting') {
        status.textContent = t('filter_collecting');
        sub.textContent = t('filter_left', { s: f.left });
        btn.textContent = t('filter_wait');
        btn.disabled = true;
    } else {
        status.textContent = t('filter_full');
        sub.textContent = t('filter_full_hint');
        btn.textContent = t('filter_return');
        btn.disabled = false;
    }

    $('#alert-box').hidden = f.stage !== 'full';
    if (lastStage === 'collecting' && f.stage === 'full') toast(t('alert_full'), 'warn');
    lastStage = f.stage;
}

function onFilterButton() {
    const f = filterInfo();
    if (f.stage === 'none') {
        state.filterInstalledAt = Date.now();
        save();
        toast(t('msg_installed'), 'success');
        renderFilter();
    } else if (f.stage === 'full') {
        openQr();
    }
}

// ===== QR при сдаче фильтра =====
let focusBeforeModal = null;
const filterId = () => 'F-' + Number(state.filterInstalledAt).toString(36).toUpperCase();

function openQr() {
    const id = filterId();
    const payload = `ESIYA:${id}:${FILTER_GRAMS}G`;
    const box = $('#qr-code');
    if (typeof qrcode === 'function') {
        const qr = qrcode(0, 'M');
        qr.addData(payload);
        qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    } else {
        box.textContent = payload; // библиотека QR не загрузилась (нет интернета)
    }
    $('#qr-id').textContent = id;
    focusBeforeModal = document.activeElement;
    $('#qr-modal').hidden = false;
    $('#qr-confirm').focus();
}

function closeQr() {
    $('#qr-modal').hidden = true;
    if (focusBeforeModal) focusBeforeModal.focus();
}

function confirmDelivery() {
    state.deliveries.unshift({ id: filterId(), date: Date.now(), grams: FILTER_GRAMS });
    state.coins += REWARD.coins;
    state.coinsEarned += REWARD.coins;
    state.filterInstalledAt = null;
    closeQr();
    toast(t('msg_returned'), 'success');
    addXP(REWARD.xp);
    renderAll();
}

// ===== Бонусы =====
function renderBonuses() {
    $('#bonus-list').innerHTML = BONUSES.map(b => `
        <div class="bonus-item">
            <div class="bonus-icon">${icon(b.icon)}</div>
            <div class="bonus-name">${esc(t('bonus_' + b.id))}</div>
            <button type="button" class="btn btn-small ${state.coins >= b.cost ? 'btn-primary' : 'btn-muted'}" data-buy="${b.id}">
                ${icon('coin', 'ic ic-sm')} ${fmtNum(b.cost)}
            </button>
        </div>`).join('');

    $('#coupon-list').innerHTML = state.coupons.length
        ? state.coupons.map(c => {
            return `<div class="coupon">
                <div>
                    <b>${esc(t('bonus_' + c.id))}</b>
                    <div class="muted small">${esc(fmtDate(c.date))} · ${esc(t('coupon_hint'))}</div>
                </div>
                <code class="coupon-code">${esc(c.code)}</code>
            </div>`;
        }).join('')
        : `<p class="empty">${esc(t('coupons_empty'))}</p>`;
}

function buy(id) {
    const bonus = BONUSES.find(b => b.id === id);
    if (!bonus) return;
    if (state.coins < bonus.cost) {
        toast(t('msg_no_coins', { n: fmtNum(bonus.cost - state.coins) }), 'error');
        return;
    }
    state.coins -= bonus.cost;
    const code = id.slice(0, 4).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    state.coupons.unshift({ id, code, date: Date.now() });
    save();
    renderHeader();
    renderBonuses();
    toast(t('msg_bought'), 'success');
}

// ===== Рейтинг =====
function renderRating() {
    const me = { name: state.name, xp: state.xp, me: true };
    const list = [...DEMO_LEADERS, me].sort((a, b) => b.xp - a.xp);
    $('#rating-list').innerHTML = list.map((u, i) => `
        <li class="rating-row ${u.me ? 'me' : ''}">
            <span class="rating-pos ${i < 3 ? 'p' + (i + 1) : ''}">${i + 1}</span>
            <span class="avatar" aria-hidden="true">${esc(initial(u.name))}</span>
            <span class="rating-name">
                <b>${esc(u.name)}${u.me ? ` (${esc(t('rating_you'))})` : ''}</b>
                <small>${esc(t('rank_' + rankIndex(u.xp)))}</small>
            </span>
            <span class="rating-xp">${fmtNum(u.xp)} XP</span>
        </li>`).join('');
}

// ===== Профиль =====
function renderProfile() {
    const grams = state.deliveries.reduce((sum, d) => sum + d.grams, 0);
    $('#p-avatar').textContent = initial(state.name);
    $('#p-name').textContent = state.name;
    $('#p-rank').textContent = t('rank_' + rankIndex(state.xp));

    $('#p-stats').innerHTML = [
        [fmtNum(state.deliveries.length), t('stat_filters')],
        [`${fmtKg(grams)} ${t('unit_kg')}`, t('stat_soot')],
        [fmtNum(state.coinsEarned), t('stat_coins')],
    ].map(([value, label]) => `<div class="stat"><b>${esc(value)}</b><small>${esc(label)}</small></div>`).join('');

    const community = DEMO_LEADERS.reduce((sum, u) => sum + u.filters, 0) * FILTER_GRAMS + grams;
    $('#p-impact').innerHTML = `
        <p>${esc(grams ? t('impact_text', { kg: fmtKg(grams) }) : t('impact_empty'))}</p>
        <p class="muted small">${esc(t('impact_community', { kg: fmtKg(community) }))}</p>`;

    $('#p-history').innerHTML = state.deliveries.length
        ? state.deliveries.map(d => `
            <div class="history-item">
                <span>${esc(fmtDate(d.date))} · <code>${esc(d.id)}</code></span>
                <b>${d.grams} ${esc(t('unit_g'))}</b>
            </div>`).join('')
        : `<p class="empty">${esc(t('history_empty'))}</p>`;
}

// ===== Навигация и вход =====
function switchPage(page) {
    document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
    document.querySelectorAll('.nav-btn').forEach(b => {
        const active = b.dataset.page === page;
        b.classList.toggle('active', active);
        if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
    if (page === 'map' && map) setTimeout(() => map.invalidateSize(), 100);
}

function renderAll() {
    renderHeader();
    renderLegend();
    renderStation();
    renderFilter();
    renderBonuses();
    renderRating();
    renderProfile();
}

function showApp() {
    $('#login-screen').hidden = true;
    $('#app').hidden = false;
    renderAll();
    initMap();
}

function showLogin() {
    $('#app').hidden = true;
    $('#login-screen').hidden = false;
    $('#login-name').value = state.name;
}

// ===== Установка как приложение (PWA) =====
let installPrompt = null;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone;

function updateInstallCard() {
    $('#install-btn').hidden = !installPrompt;
    $('#ios-hint').hidden = !isIos;
    $('#install-card').hidden = !installPrompt && !isIos;
}

window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installPrompt = e;
    updateInstallCard();
});
window.addEventListener('appinstalled', () => {
    installPrompt = null;
    updateInstallCard();
    toast(t('installed'), 'success');
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW', err));
}

// ===== События =====
document.addEventListener('click', e => {
    const langBtn = e.target.closest('[data-lang]');
    if (langBtn) setLang(langBtn.dataset.lang);

    const navBtn = e.target.closest('.nav-btn');
    if (navBtn) switchPage(navBtn.dataset.page);

    const buyBtn = e.target.closest('[data-buy]');
    if (buyBtn) buy(buyBtn.dataset.buy);
});

$('#login-form').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#login-name').value.trim();
    if (!name) {
        toast(t('login_name_required'), 'error');
        $('#login-name').focus();
        return;
    }
    state.name = name;
    state.loggedIn = true;
    save();
    showApp();
});

$('#filter-btn').addEventListener('click', onFilterButton);
$('#alert-box').addEventListener('click', () => switchPage('garage'));
$('#qr-confirm').addEventListener('click', confirmDelivery);
$('#qr-cancel').addEventListener('click', closeQr);
$('#qr-modal').addEventListener('click', e => { if (e.target.id === 'qr-modal') closeQr(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#qr-modal').hidden) closeQr(); });

$('#install-btn').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    updateInstallCard();
});

$('#logout-btn').addEventListener('click', () => {
    state.loggedIn = false;
    save();
    showLogin();
});

$('#reset-btn').addEventListener('click', () => {
    if (!confirm(t('reset_confirm'))) return;
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
});

// ===== Запуск =====
applyTranslations();
updateInstallCard();
if (state.loggedIn) showApp(); else showLogin();
setInterval(() => { if (state.loggedIn) renderFilter(); }, 500);
