/* 마이 카케부 - 순수 Vanilla JS + IndexedDB 차계부 앱 */
(() => {
  'use strict';

  const DB_NAME = 'my-carlog-db';
  const DB_VERSION = 1;
  const STORE_RECORDS = 'records';
  const STORE_META = 'meta';
  const MAX_PHOTOS = 3;

  const LS_RECORDS_KEY = 'my-carlog-records-v1';
  const LS_META_KEY = 'my-carlog-meta-v1';
  const memoryStore = { records: [], meta: {} };

  const state = {
    db: null,
    storageMode: 'memory', // 'idb' | 'localStorage' | 'memory'
    records: [],
    carName: '내 차 관리 기록',
    currentView: 'home',
    calendarYear: new Date().getFullYear(),
    calendarMonth: new Date().getMonth(), // 0-11
    selectedDate: getTodayString(),
    historyType: 'all',
    historySearch: '',
    historyMonth: '',
    formType: 'maintenance',
    draftPhotos: [],
    editingId: null,
    activeDetailId: null,
    efficiencyMap: new Map()
  };

  /* -------------------- 유틸 -------------------- */
  function getTodayString() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatDateYMD(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseLocalDate(str) {
    if (!str) return null;
    const [y, m, d] = str.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  function getDdayText(dateStr) {
    const target = parseLocalDate(dateStr);
    if (!target) return '';
    const today = parseLocalDate(getTodayString());
    const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return { text: 'D-Day', overdue: false };
    if (diffDays > 0) return { text: `D-${diffDays}`, overdue: false };
    return { text: `D+${Math.abs(diffDays)} 지남`, overdue: true };
  }

  function formatWon(num) {
    const n = Number(num) || 0;
    return `${n.toLocaleString('ko-KR')}원`;
  }

  function formatKm(num) {
    if (num === null || num === undefined || num === '') return '-';
    const n = Number(num);
    if (Number.isNaN(n) || n <= 0) return '-';
    return `${n.toLocaleString('ko-KR')}km`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    return `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2300);
  }

  /* -------------------- 저장소 (IndexedDB → localStorage → 메모리 자동 폴백) -------------------- */
  function canUseLocalStorage() {
    try {
      const testKey = '__carlog_test__';
      localStorage.setItem(testKey, '1');
      localStorage.removeItem(testKey);
      return true;
    } catch {
      return false;
    }
  }

  function lsReadRecords() {
    try {
      const raw = localStorage.getItem(LS_RECORDS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function lsWriteRecords(records) {
    localStorage.setItem(LS_RECORDS_KEY, JSON.stringify(records));
  }

  function lsReadMeta() {
    try {
      const raw = localStorage.getItem(LS_META_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function lsWriteMeta(meta) {
    localStorage.setItem(LS_META_KEY, JSON.stringify(meta));
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('IndexedDB open timeout'));
        }
      }, 2000);

      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }

      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_RECORDS)) {
          db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(req.result);
        }
      };
      req.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(req.error || new Error('IndexedDB open error'));
        }
      };
      req.onblocked = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('IndexedDB blocked'));
        }
      };
    });
  }

  function dbGetAllRecords() {
    if (state.storageMode === 'idb' && state.db) {
      return new Promise((resolve, reject) => {
        const tx = state.db.transaction(STORE_RECORDS, 'readonly');
        const req = tx.objectStore(STORE_RECORDS).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    }
    if (state.storageMode === 'localStorage') {
      return Promise.resolve(lsReadRecords());
    }
    return Promise.resolve([...memoryStore.records]);
  }

  function dbPutRecord(record) {
    if (state.storageMode === 'idb' && state.db) {
      return new Promise((resolve, reject) => {
        const tx = state.db.transaction(STORE_RECORDS, 'readwrite');
        tx.objectStore(STORE_RECORDS).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    if (state.storageMode === 'localStorage') {
      const list = lsReadRecords();
      const idx = list.findIndex((r) => r.id === record.id);
      if (idx >= 0) list[idx] = record;
      else list.push(record);
      lsWriteRecords(list);
      return Promise.resolve();
    }
    const idx = memoryStore.records.findIndex((r) => r.id === record.id);
    if (idx >= 0) memoryStore.records[idx] = record;
    else memoryStore.records.push(record);
    return Promise.resolve();
  }

  function dbDeleteRecord(id) {
    if (state.storageMode === 'idb' && state.db) {
      return new Promise((resolve, reject) => {
        const tx = state.db.transaction(STORE_RECORDS, 'readwrite');
        tx.objectStore(STORE_RECORDS).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    if (state.storageMode === 'localStorage') {
      const list = lsReadRecords().filter((r) => r.id !== id);
      lsWriteRecords(list);
      return Promise.resolve();
    }
    memoryStore.records = memoryStore.records.filter((r) => r.id !== id);
    return Promise.resolve();
  }

  function dbClearRecords() {
    if (state.storageMode === 'idb' && state.db) {
      return new Promise((resolve, reject) => {
        const tx = state.db.transaction(STORE_RECORDS, 'readwrite');
        tx.objectStore(STORE_RECORDS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    if (state.storageMode === 'localStorage') {
      lsWriteRecords([]);
      return Promise.resolve();
    }
    memoryStore.records = [];
    return Promise.resolve();
  }

  function dbGetMeta(key) {
    if (state.storageMode === 'idb' && state.db) {
      return new Promise((resolve, reject) => {
        const tx = state.db.transaction(STORE_META, 'readonly');
        const req = tx.objectStore(STORE_META).get(key);
        req.onsuccess = () => resolve(req.result ? req.result.value : null);
        req.onerror = () => reject(req.error);
      });
    }
    if (state.storageMode === 'localStorage') {
      const meta = lsReadMeta();
      return Promise.resolve(key in meta ? meta[key] : null);
    }
    return Promise.resolve(key in memoryStore.meta ? memoryStore.meta[key] : null);
  }

  function dbSetMeta(key, value) {
    if (state.storageMode === 'idb' && state.db) {
      return new Promise((resolve, reject) => {
        const tx = state.db.transaction(STORE_META, 'readwrite');
        tx.objectStore(STORE_META).put({ key, value });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    if (state.storageMode === 'localStorage') {
      const meta = lsReadMeta();
      meta[key] = value;
      lsWriteMeta(meta);
      return Promise.resolve();
    }
    memoryStore.meta[key] = value;
    return Promise.resolve();
  }

  async function refreshRecords() {
    const all = await dbGetAllRecords();
    all.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    state.records = all;
    computeFuelEfficiency();
    renderAll();
  }

  /* -------------------- 연비 계산 -------------------- */
  function computeFuelEfficiency() {
    const map = new Map();
    const fuelWithOdo = state.records
      .filter((r) => r.type === 'fuel' && Number(r.odometer) > 0 && Number(r.volume) > 0)
      .sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return Number(a.odometer) - Number(b.odometer);
      });

    for (let i = 1; i < fuelWithOdo.length; i++) {
      const prev = fuelWithOdo[i - 1];
      const curr = fuelWithOdo[i];
      const dist = Number(curr.odometer) - Number(prev.odometer);
      const vol = Number(curr.volume);
      if (dist > 0 && vol > 0) {
        const eff = dist / vol;
        if (eff >= 1 && eff <= 80) {
          map.set(curr.id, Number(eff.toFixed(2)));
        }
      }
    }
    state.efficiencyMap = map;
  }

  /* -------------------- 이미지 압축 -------------------- */
  function compressImage(file, maxSize = 1280, quality = 0.72) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          if (width > maxSize || height > maxSize) {
            if (width >= height) {
              height = Math.round((height * maxSize) / width);
              width = maxSize;
            } else {
              width = Math.round((width * maxSize) / height);
              height = maxSize;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = () => reject(new Error('이미지 로드 실패'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  /* -------------------- 화면 전환 -------------------- */
  function switchView(viewName) {
    state.currentView = viewName;
    document.querySelectorAll('.view').forEach((el) => {
      el.classList.toggle('active', el.id === `view-${viewName}`);
    });
    document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });
    if (viewName === 'calendar') renderCalendar();
    if (viewName === 'history') renderHistory();
    if (viewName === 'settings') renderSettings();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /* -------------------- 렌더링 공통 카드 -------------------- */
  function buildRecordCardHtml(rec, options = {}) {
    const isNextCard = Boolean(options.isNextCard);
    const isFuel = rec.type === 'fuel';
    const nextItemTitle = (rec.item || '정비').trim();
    const title = isNextCard
      ? /(교체|교환|점검)$/.test(nextItemTitle)
        ? `${nextItemTitle} 예정`
        : `${nextItemTitle} 교체 예정`
      : isFuel
      ? `${rec.fuelType || '주유'} ${rec.volume ? `${rec.volume}L` : ''}`.trim()
      : rec.item || '정비 기록';

    const iconClass = isNextCard ? 'next' : isFuel ? 'fuel' : 'maintenance';
    const iconEmoji = isNextCard ? '⏰' : isFuel ? '⛽' : '🔧';

    const metaParts = [];
    metaParts.push(isNextCard ? `정비일 ${rec.date}` : rec.date);
    if (isFuel && rec.station) metaParts.push(rec.station);
    if (!isFuel && rec.shop) metaParts.push(rec.shop);
    if (Number(rec.odometer) > 0) metaParts.push(formatKm(rec.odometer));

    const badges = [];
    if (isNextCard || (!isFuel && rec.nextDate)) {
      const dd = getDdayText(rec.nextDate);
      badges.push(
        `<span class="badge ${dd.overdue ? 'badge-overdue' : 'badge-next'}">다음교체 ${rec.nextDate} (${dd.text})</span>`
      );
    }
    if (isFuel && state.efficiencyMap.has(rec.id)) {
      badges.push(`<span class="badge badge-eff">연비 ${state.efficiencyMap.get(rec.id)} km/L</span>`);
    }
    if (Array.isArray(rec.photos) && rec.photos.length > 0) {
      badges.push(`<span class="badge badge-photo">📎 영수증 ${rec.photos.length}</span>`);
    }

    return `
      <article class="record-card ${isNextCard ? 'is-next' : ''}" data-record-id="${escapeHtml(rec.id)}">
        <div class="record-icon ${iconClass}">${iconEmoji}</div>
        <div class="record-body">
          <div class="record-title-row">
            <h3 class="record-title">${escapeHtml(title)}</h3>
            <span class="record-cost">${isNextCard ? '' : escapeHtml(formatWon(rec.cost))}</span>
          </div>
          <div class="record-meta">${metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join('')}</div>
          ${badges.length ? `<div class="record-badges">${badges.join('')}</div>` : ''}
        </div>
      </article>
    `;
  }

  function renderAll() {
    document.getElementById('headerCarLabel').textContent = state.carName || '내 차 관리 기록';
    renderHome();
    renderCalendar();
    renderHistory();
    renderSettings();
  }

  /* -------------------- 1. 홈 렌더링 -------------------- */
  function renderHome() {
    const today = new Date();
    const monthPrefix = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const yearPrefix = `${today.getFullYear()}-`;

    let monthRepair = 0;
    let monthFuel = 0;
    let yearTotal = 0;
    let latestOdo = 0;

    state.records.forEach((r) => {
      const cost = Number(r.cost) || 0;
      if (r.date && r.date.startsWith(yearPrefix)) yearTotal += cost;
      if (r.date && r.date.startsWith(monthPrefix)) {
        if (r.type === 'fuel') monthFuel += cost;
        else monthRepair += cost;
      }
      if (Number(r.odometer) > latestOdo) latestOdo = Number(r.odometer);
    });

    document.getElementById('homeMonthLabel').textContent = `${today.getMonth() + 1}월 총 지출`;
    document.getElementById('homeMonthTotal').textContent = formatWon(monthRepair + monthFuel);
    document.getElementById('homeMonthRepair').textContent = formatWon(monthRepair);
    document.getElementById('homeMonthFuel').textContent = formatWon(monthFuel);
    document.getElementById('homeYearTotal').textContent = `올해 ${formatWon(yearTotal)}`;

    const effValues = Array.from(state.efficiencyMap.values());
    const avgEff = effValues.length
      ? (effValues.reduce((a, b) => a + b, 0) / effValues.length).toFixed(1)
      : null;

    document.getElementById('homeAvgEfficiency').textContent = avgEff ? `${avgEff} km/L` : '-';
    document.getElementById('homeEfficiencyHint').textContent = avgEff
      ? `${effValues.length}회 구간 평균`
      : '주유 누적거리 2회 이상 입력 시 계산';
    document.getElementById('homeLatestOdo').textContent = latestOdo > 0 ? formatKm(latestOdo) : '-';
    document.getElementById('homeRecordCount').textContent = `총 ${state.records.length}건 기록됨`;

    // 다가오는 교체 예정일 (오늘 이후 또는 30일 이내 지난 미도래/지난 항목 포함 상위 3건)
    const upcoming = state.records
      .filter((r) => r.type === 'maintenance' && r.nextDate)
      .sort((a, b) => a.nextDate.localeCompare(b.nextDate))
      .slice(0, 3);

    const upcomingEl = document.getElementById('upcomingList');
    if (upcoming.length === 0) {
      upcomingEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-emoji">📅</span>
          <p>등록된 다음 교체 예정일이 없습니다.</p>
          <button type="button" class="pill-btn" data-open-modal="maintenance">정비 일정 추가</button>
        </div>
      `;
    } else {
      upcomingEl.innerHTML = upcoming.map((r) => buildRecordCardHtml(r, { isNextCard: true })).join('');
    }

    // 최근 기록 상위 3건
    const recent = state.records.slice(0, 3);
    const recentEl = document.getElementById('recentList');
    if (recent.length === 0) {
      recentEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-emoji">🚗</span>
          <p>아직 기록이 없습니다.<br/>하단의 + 버튼으로 첫 차계부를 작성해 보세요!</p>
        </div>
      `;
    } else {
      recentEl.innerHTML = recent.map((r) => buildRecordCardHtml(r)).join('');
    }
  }

  /* -------------------- 2. 달력 렌더링 -------------------- */
  function renderCalendar() {
    const year = state.calendarYear;
    const month = state.calendarMonth; // 0-11
    document.getElementById('calMonthTitle').textContent = `${year}년 ${month + 1}월`;

    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const markerMap = new Map();
    const addMarker = (dateStr, kind) => {
      if (!dateStr) return;
      if (!markerMap.has(dateStr)) markerMap.set(dateStr, new Set());
      markerMap.get(dateStr).add(kind);
    };

    state.records.forEach((r) => {
      if (r.type === 'fuel') {
        addMarker(r.date, 'fuel');
      } else {
        addMarker(r.date, 'repair');
        if (r.nextDate) addMarker(r.nextDate, 'next');
      }
    });

    const todayStr = getTodayString();
    const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;
    let html = '';

    for (let i = 0; i < totalCells; i++) {
      let cellDate;
      let isOther = false;
      if (i < startWeekday) {
        cellDate = new Date(year, month - 1, prevMonthDays - startWeekday + 1 + i);
        isOther = true;
      } else if (i >= startWeekday + daysInMonth) {
        cellDate = new Date(year, month + 1, i - (startWeekday + daysInMonth) + 1);
        isOther = true;
      } else {
        cellDate = new Date(year, month, i - startWeekday + 1);
      }

      const dateStr = formatDateYMD(cellDate);
      const dayOfWeek = cellDate.getDay();
      const markers = markerMap.get(dateStr);

      const classes = ['cal-cell'];
      if (isOther) classes.push('other-month');
      if (dayOfWeek === 0) classes.push('is-sun');
      if (dayOfWeek === 6) classes.push('is-sat');
      if (dateStr === todayStr) classes.push('is-today');
      if (dateStr === state.selectedDate) classes.push('is-selected');

      let dotsHtml = '';
      if (markers) {
        if (markers.has('repair')) dotsHtml += '<i class="dot dot-repair"></i>';
        if (markers.has('fuel')) dotsHtml += '<i class="dot dot-fuel"></i>';
        if (markers.has('next')) dotsHtml += '<i class="dot dot-next"></i>';
      }

      html += `
        <button type="button" class="${classes.join(' ')}" data-date="${dateStr}">
          <span>${cellDate.getDate()}</span>
          <span class="cal-dots">${dotsHtml}</span>
        </button>
      `;
    }

    document.getElementById('calendarGrid').innerHTML = html;
    renderCalendarDayList();
  }

  function renderCalendarDayList() {
    const sel = state.selectedDate;
    document.getElementById('calSelectedTitle').textContent = `${sel} 일정`;

    const doneRecords = state.records.filter((r) => r.date === sel);
    const nextRecords = state.records.filter((r) => r.type === 'maintenance' && r.nextDate === sel);

    const listEl = document.getElementById('calendarDayList');
    if (doneRecords.length === 0 && nextRecords.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <p>이 날짜에 등록된 수리·주유·교체 예정 내역이 없습니다.</p>
        </div>
      `;
      return;
    }

    const parts = [];
    nextRecords.forEach((r) => parts.push(buildRecordCardHtml(r, { isNextCard: true })));
    doneRecords.forEach((r) => parts.push(buildRecordCardHtml(r)));
    listEl.innerHTML = parts.join('');
  }

  /* -------------------- 3. 내역 목록 렌더링 -------------------- */
  function renderHistory() {
    const keyword = state.historySearch.trim().toLowerCase();
    const monthFilter = state.historyMonth;

    document.getElementById('historyClearMonth').classList.toggle('hidden', !monthFilter);

    const filtered = state.records.filter((r) => {
      if (state.historyType !== 'all' && r.type !== state.historyType) return false;
      if (monthFilter && (!r.date || !r.date.startsWith(monthFilter))) return false;
      if (keyword) {
        const hay = [r.item, r.shop, r.station, r.fuelType, r.note, r.date]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });

    const total = filtered.reduce((sum, r) => sum + (Number(r.cost) || 0), 0);
    document.getElementById('historyCount').textContent = `${filtered.length}건`;
    document.getElementById('historyTotal').textContent = formatWon(total);

    const listEl = document.getElementById('historyList');
    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-emoji">🔍</span>
          <p>조건에 맞는 기록이 없습니다.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map((r) => buildRecordCardHtml(r)).join('');
  }

  /* -------------------- 4. 설정 렌더링 -------------------- */
  function renderSettings() {
    const maintCount = state.records.filter((r) => r.type === 'maintenance').length;
    const fuelCount = state.records.filter((r) => r.type === 'fuel').length;
    const photoCount = state.records.reduce(
      (sum, r) => sum + (Array.isArray(r.photos) ? r.photos.length : 0),
      0
    );

    document.getElementById('statMaintCount').textContent = `${maintCount}건`;
    document.getElementById('statFuelCount').textContent = `${fuelCount}건`;
    document.getElementById('statPhotoCount').textContent = `${photoCount}장`;
    document.getElementById('carNameInput').value = state.carName === '내 차 관리 기록' ? '' : state.carName;
  }

  /* -------------------- 기록 모달 -------------------- */
  function setFormType(type) {
    state.formType = type;
    document.querySelectorAll('#recordTypeTabs .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.formType === type);
    });
    document.getElementById('maintenanceFields').classList.toggle('hidden', type !== 'maintenance');
    document.getElementById('fuelFields').classList.toggle('hidden', type !== 'fuel');
  }

  function renderDraftPhotos() {
    document.getElementById('photoCountLabel').textContent = `${state.draftPhotos.length} / ${MAX_PHOTOS}`;
    document.getElementById('photoPickerBtn').classList.toggle('hidden', state.draftPhotos.length >= MAX_PHOTOS);
    const grid = document.getElementById('photoPreviewGrid');
    grid.innerHTML = state.draftPhotos
      .map(
        (src, idx) => `
        <div class="photo-thumb">
          <img src="${src}" alt="첨부 영수증 ${idx + 1}" data-zoom-src="${src}" />
          <button type="button" class="photo-remove" data-remove-photo="${idx}" aria-label="사진 삭제">✕</button>
        </div>
      `
      )
      .join('');
  }

  function openRecordModal({ type = 'maintenance', date = null, record = null } = {}) {
    state.editingId = record ? record.id : null;
    state.draftPhotos = record && Array.isArray(record.photos) ? [...record.photos] : [];

    document.getElementById('recordForm').reset();
    document.getElementById('recordModalTitle').textContent = record ? '기록 수정' : '새 기록 작성';
    document.getElementById('recordId').value = state.editingId || '';
    document.getElementById('fieldDate').value = record ? record.date : date || getTodayString();

    const targetType = record ? record.type : type;
    setFormType(targetType);

    if (record) {
      document.getElementById('fieldNote').value = record.note || '';
      if (record.type === 'maintenance') {
        document.getElementById('fieldItem').value = record.item || '';
        document.getElementById('fieldShop').value = record.shop || '';
        document.getElementById('fieldCost').value = record.cost ?? '';
        document.getElementById('fieldOdo').value = record.odometer ?? '';
        document.getElementById('fieldNextDate').value = record.nextDate || '';
      } else {
        document.getElementById('fieldFuelType').value = record.fuelType || '휘발유';
        document.getElementById('fieldStation').value = record.station || '';
        document.getElementById('fieldFuelCost').value = record.cost ?? '';
        document.getElementById('fieldFuelVolume').value = record.volume ?? '';
        document.getElementById('fieldFuelUnitPrice').value = record.unitPrice ?? '';
        document.getElementById('fieldFuelOdo').value = record.odometer ?? '';
      }
    }

    updateFuelCalcHint();
    renderDraftPhotos();
    document.getElementById('recordModal').classList.remove('hidden');
  }

  function closeRecordModal() {
    document.getElementById('recordModal').classList.add('hidden');
  }

  function updateFuelCalcHint() {
    const cost = Number(document.getElementById('fieldFuelCost').value);
    const vol = Number(document.getElementById('fieldFuelVolume').value);
    const unitInput = document.getElementById('fieldFuelUnitPrice');
    const hint = document.getElementById('fuelCalcHint');

    if (cost > 0 && vol > 0) {
      const calcUnit = Math.round(cost / vol);
      if (!unitInput.value) unitInput.value = calcUnit;
      hint.textContent = `계산된 단가: 약 ${calcUnit.toLocaleString('ko-KR')}원/L`;
    } else {
      hint.textContent = '주유 금액과 주유량을 입력하면 단가가 자동 계산됩니다.';
    }
  }

  async function handleSaveRecord(e) {
    e.preventDefault();
    const date = document.getElementById('fieldDate').value;
    if (!date) {
      showToast('날짜를 선택해 주세요.');
      return;
    }

    const note = document.getElementById('fieldNote').value.trim();
    const now = Date.now();
    let rec;

    if (state.formType === 'maintenance') {
      const item = document.getElementById('fieldItem').value.trim();
      const costRaw = document.getElementById('fieldCost').value;
      if (!item) {
        showToast('수리 내역을 입력해 주세요.');
        return;
      }
      if (costRaw === '' || Number(costRaw) < 0) {
        showToast('비용을 올바르게 입력해 주세요.');
        return;
      }
      rec = {
        id: state.editingId || uid(),
        type: 'maintenance',
        date,
        item,
        shop: document.getElementById('fieldShop').value.trim(),
        cost: Number(costRaw),
        odometer: document.getElementById('fieldOdo').value
          ? Number(document.getElementById('fieldOdo').value)
          : null,
        nextDate: document.getElementById('fieldNextDate').value || '',
        note,
        photos: [...state.draftPhotos],
        updatedAt: now
      };
    } else {
      const costRaw = document.getElementById('fieldFuelCost').value;
      const volRaw = document.getElementById('fieldFuelVolume').value;
      if (costRaw === '' || Number(costRaw) <= 0) {
        showToast('주유 금액을 입력해 주세요.');
        return;
      }
      if (volRaw === '' || Number(volRaw) <= 0) {
        showToast('주유량을 입력해 주세요.');
        return;
      }
      const cost = Number(costRaw);
      const volume = Number(volRaw);
      const unitRaw = document.getElementById('fieldFuelUnitPrice').value;
      const unitPrice = unitRaw ? Number(unitRaw) : Math.round(cost / volume);

      rec = {
        id: state.editingId || uid(),
        type: 'fuel',
        date,
        fuelType: document.getElementById('fieldFuelType').value,
        station: document.getElementById('fieldStation').value.trim(),
        cost,
        volume,
        unitPrice,
        odometer: document.getElementById('fieldFuelOdo').value
          ? Number(document.getElementById('fieldFuelOdo').value)
          : null,
        note,
        photos: [...state.draftPhotos],
        updatedAt: now
      };
    }

    const wasEditing = Boolean(state.editingId);
    try {
      await dbPutRecord(rec);
    } catch (err) {
      console.error(err);
      showToast('저장에 실패했습니다. 사진 용량을 줄여 다시 시도해 주세요.');
      return;
    }
    closeRecordModal();
    await refreshRecords();
    showToast(wasEditing ? '기록이 수정되었습니다.' : '새 기록이 저장되었습니다.');
  }

  /* -------------------- 상세 보기 모달 -------------------- */
  function openDetailModal(id) {
    const rec = state.records.find((r) => r.id === id);
    if (!rec) return;
    state.activeDetailId = id;

    const isFuel = rec.type === 'fuel';
    const title = isFuel ? `${rec.fuelType || '주유'} 기록` : rec.item || '정비 기록';
    const rows = [];

    rows.push(['날짜', rec.date]);
    if (isFuel) {
      rows.push(['유종', rec.fuelType || '-']);
      rows.push(['주유소', rec.station || '-']);
      rows.push(['주유량', rec.volume ? `${rec.volume} L (kWh)` : '-']);
      rows.push(['단가', rec.unitPrice ? `${Number(rec.unitPrice).toLocaleString('ko-KR')}원/L` : '-']);
      rows.push(['누적 운행거리', formatKm(rec.odometer)]);
      if (state.efficiencyMap.has(rec.id)) {
        rows.push(['구간 연비', `${state.efficiencyMap.get(rec.id)} km/L`]);
      }
    } else {
      rows.push(['수리 내역', rec.item || '-']);
      rows.push(['수리처', rec.shop || '-']);
      rows.push(['운행거리', formatKm(rec.odometer)]);
      if (rec.nextDate) {
        const dd = getDdayText(rec.nextDate);
        rows.push(['다음 교체일', `${rec.nextDate} (${dd.text})`]);
      } else {
        rows.push(['다음 교체일', '-']);
      }
    }
    rows.push(['비고', rec.note || '-']);

    const photosHtml =
      Array.isArray(rec.photos) && rec.photos.length > 0
        ? `
          <div class="detail-photos-title">영수증 사진 (${rec.photos.length}장 · 터치하여 확대)</div>
          <div class="photo-preview-grid">
            ${rec.photos
              .map(
                (src, idx) => `
                <div class="photo-thumb">
                  <img src="${src}" alt="영수증 ${idx + 1}" data-zoom-src="${src}" />
                </div>
              `
              )
              .join('')}
          </div>
        `
        : '';

    document.getElementById('detailModalBody').innerHTML = `
      <div class="detail-hero">
        <div>
          <div class="detail-hero-title">${escapeHtml(title)}</div>
          <div class="detail-hero-type">${isFuel ? '⛽ 주유 기록' : '🔧 정비/수리 기록'}</div>
        </div>
        <div class="detail-hero-cost ${isFuel ? 'fuel' : ''}">${escapeHtml(formatWon(rec.cost))}</div>
      </div>
      <table class="detail-table">
        ${rows
          .map(
            ([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`
          )
          .join('')}
      </table>
      ${photosHtml}
    `;

    document.getElementById('detailModal').classList.remove('hidden');
  }

  function closeDetailModal() {
    document.getElementById('detailModal').classList.add('hidden');
    state.activeDetailId = null;
  }

  /* -------------------- 라이트박스 -------------------- */
  function openLightbox(src) {
    document.getElementById('lightboxImg').src = src;
    document.getElementById('lightbox').classList.remove('hidden');
  }

  function closeLightbox() {
    document.getElementById('lightbox').classList.add('hidden');
    document.getElementById('lightboxImg').src = '';
  }

  /* -------------------- 백업 / 복원 / 샘플 -------------------- */
  function exportBackup() {
    const payload = {
      app: 'my-carlog',
      version: 1,
      exportedAt: new Date().toISOString(),
      carName: state.carName,
      records: state.records
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `차계부_백업_${getTodayString()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('백업 파일이 저장되었습니다.');
  }

  async function importBackup(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.records)) {
        showToast('올바른 차계부 백업 파일이 아닙니다.');
        return;
      }
      if (!confirm(`${data.records.length}건의 기록을 가져옵니다. 기존 데이터에 병합할까요?`)) return;
      for (const rec of data.records) {
        if (rec && rec.id && rec.date && rec.type) {
          await dbPutRecord(rec);
        }
      }
      if (data.carName) {
        state.carName = data.carName;
        await dbSetMeta('carName', data.carName);
      }
      await refreshRecords();
      showToast('백업 데이터를 성공적으로 복원했습니다.');
    } catch {
      showToast('파일을 읽는 중 오류가 발생했습니다.');
    }
  }

  async function seedSampleData() {
    if (state.records.length > 0 && !confirm('기존 기록에 예시 데이터를 추가할까요?')) return;
    const today = new Date();
    const daysOffset = (offset) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
      return formatDateYMD(d);
    };

    const samples = [
      {
        id: uid(),
        type: 'maintenance',
        date: daysOffset(-24),
        item: '엔진오일 교환',
        shop: '블루핸즈 역삼점',
        cost: 88000,
        odometer: 44800,
        nextDate: daysOffset(14),
        note: '합성유 5W-30, 오일필터/에어클리너 함께 교체',
        photos: [],
        updatedAt: Date.now() - 4000
      },
      {
        id: uid(),
        type: 'fuel',
        date: daysOffset(-18),
        fuelType: '휘발유',
        station: 'SK에너지 강남주유소',
        cost: 68000,
        volume: 41.2,
        unitPrice: 1650,
        odometer: 44950,
        note: '만땅 주유',
        photos: [],
        updatedAt: Date.now() - 3000
      },
      {
        id: uid(),
        type: 'maintenance',
        date: daysOffset(-9),
        item: '와이퍼 교체',
        shop: '셀프 교체',
        cost: 22000,
        odometer: 45320,
        nextDate: daysOffset(180),
        note: '발수 코팅 와이퍼 650/400mm',
        photos: [],
        updatedAt: Date.now() - 2000
      },
      {
        id: uid(),
        type: 'fuel',
        date: daysOffset(-3),
        fuelType: '휘발유',
        station: 'GS칼텍스 테헤란점',
        cost: 70000,
        volume: 42.7,
        unitPrice: 1639,
        odometer: 45520,
        note: '',
        photos: [],
        updatedAt: Date.now() - 1000
      }
    ];

    for (const r of samples) {
      await dbPutRecord(r);
    }
    await refreshRecords();
    showToast('예시 데이터 4건이 추가되었습니다.');
  }

  /* -------------------- 이벤트 바인딩 -------------------- */
  function bindEvents() {
    // 하단 네비 & 섹션 링크
    document.addEventListener('click', (e) => {
      const navBtn = e.target.closest('[data-nav]');
      if (navBtn) {
        switchView(navBtn.dataset.nav);
        return;
      }

      const openModalBtn = e.target.closest('[data-open-modal]');
      if (openModalBtn) {
        openRecordModal({ type: openModalBtn.dataset.openModal });
        return;
      }

      const chip = e.target.closest('[data-chip]');
      if (chip) {
        document.getElementById('fieldItem').value = chip.dataset.chip;
        document.getElementById('fieldItem').focus();
        return;
      }

      const zoomImg = e.target.closest('[data-zoom-src]');
      if (zoomImg) {
        openLightbox(zoomImg.dataset.zoomSrc);
        return;
      }

      const removePhotoBtn = e.target.closest('[data-remove-photo]');
      if (removePhotoBtn) {
        const idx = Number(removePhotoBtn.dataset.removePhoto);
        state.draftPhotos.splice(idx, 1);
        renderDraftPhotos();
        return;
      }

      const calCell = e.target.closest('[data-date]');
      if (calCell) {
        state.selectedDate = calCell.dataset.date;
        const d = parseLocalDate(state.selectedDate);
        if (d) {
          state.calendarYear = d.getFullYear();
          state.calendarMonth = d.getMonth();
        }
        renderCalendar();
        return;
      }

      const card = e.target.closest('[data-record-id]');
      if (card) {
        openDetailModal(card.dataset.recordId);
      }
    });

    // 상단/하단 추가 버튼
    document.getElementById('headerAddBtn').addEventListener('click', () => openRecordModal());
    document.getElementById('fabAddBtn').addEventListener('click', () => openRecordModal());
    document.getElementById('calAddOnDateBtn').addEventListener('click', () =>
      openRecordModal({ date: state.selectedDate })
    );

    // 기록 모달 닫기/제출/탭 전환
    document.getElementById('closeRecordModal').addEventListener('click', closeRecordModal);
    document.getElementById('cancelRecordBtn').addEventListener('click', closeRecordModal);
    document.getElementById('recordForm').addEventListener('submit', handleSaveRecord);

    document.querySelectorAll('#recordTypeTabs .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => setFormType(btn.dataset.formType));
    });

    // 주유 자동 단가 계산
    document.getElementById('fieldFuelCost').addEventListener('input', updateFuelCalcHint);
    document.getElementById('fieldFuelVolume').addEventListener('input', updateFuelCalcHint);

    // 영수증 사진 첨부
    document.getElementById('fieldPhotos').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      const remain = MAX_PHOTOS - state.draftPhotos.length;
      if (remain <= 0) {
        showToast(`영수증 사진은 최대 ${MAX_PHOTOS}장까지 첨부할 수 있습니다.`);
        return;
      }
      const targetFiles = files.slice(0, remain);
      for (const file of targetFiles) {
        try {
          const dataUrl = await compressImage(file);
          state.draftPhotos.push(dataUrl);
        } catch {
          showToast('일부 이미지를 불러오지 못했습니다.');
        }
      }
      renderDraftPhotos();
    });

    // 상세 모달
    document.getElementById('closeDetailModal').addEventListener('click', closeDetailModal);
    document.getElementById('detailEditBtn').addEventListener('click', () => {
      const rec = state.records.find((r) => r.id === state.activeDetailId);
      closeDetailModal();
      if (rec) openRecordModal({ record: rec });
    });
    document.getElementById('detailDeleteBtn').addEventListener('click', async () => {
      if (!state.activeDetailId) return;
      if (!confirm('이 기록을 삭제하시겠습니까?')) return;
      await dbDeleteRecord(state.activeDetailId);
      closeDetailModal();
      await refreshRecords();
      showToast('기록이 삭제되었습니다.');
    });

    // 모달 바깥 영역 클릭 닫기
    document.getElementById('recordModal').addEventListener('click', (e) => {
      if (e.target.id === 'recordModal') closeRecordModal();
    });
    document.getElementById('detailModal').addEventListener('click', (e) => {
      if (e.target.id === 'detailModal') closeDetailModal();
    });

    // 라이트박스
    document.getElementById('closeLightbox').addEventListener('click', closeLightbox);
    document.getElementById('lightbox').addEventListener('click', (e) => {
      if (e.target.id === 'lightbox') closeLightbox();
    });

    // 달력 이동
    document.getElementById('calPrevBtn').addEventListener('click', () => {
      state.calendarMonth -= 1;
      if (state.calendarMonth < 0) {
        state.calendarMonth = 11;
        state.calendarYear -= 1;
      }
      renderCalendar();
    });
    document.getElementById('calNextBtn').addEventListener('click', () => {
      state.calendarMonth += 1;
      if (state.calendarMonth > 11) {
        state.calendarMonth = 0;
        state.calendarYear += 1;
      }
      renderCalendar();
    });
    document.getElementById('calTodayBtn').addEventListener('click', () => {
      const now = new Date();
      state.calendarYear = now.getFullYear();
      state.calendarMonth = now.getMonth();
      state.selectedDate = getTodayString();
      renderCalendar();
    });

    // 내역 필터
    document.querySelectorAll('[data-history-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.historyType = btn.dataset.historyType;
        document.querySelectorAll('[data-history-type]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderHistory();
      });
    });
    document.getElementById('historySearch').addEventListener('input', (e) => {
      state.historySearch = e.target.value;
      renderHistory();
    });
    document.getElementById('historyMonth').addEventListener('change', (e) => {
      state.historyMonth = e.target.value;
      renderHistory();
    });
    document.getElementById('historyClearMonth').addEventListener('click', () => {
      state.historyMonth = '';
      document.getElementById('historyMonth').value = '';
      renderHistory();
    });

    // 설정
    document.getElementById('saveCarNameBtn').addEventListener('click', async () => {
      const val = document.getElementById('carNameInput').value.trim();
      state.carName = val || '내 차 관리 기록';
      await dbSetMeta('carName', state.carName);
      document.getElementById('headerCarLabel').textContent = state.carName;
      showToast('차량 정보가 저장되었습니다.');
    });
    document.getElementById('exportBtn').addEventListener('click', exportBackup);
    document.getElementById('importInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      await importBackup(file);
    });
    document.getElementById('seedSampleBtn').addEventListener('click', seedSampleData);
    document.getElementById('clearAllBtn').addEventListener('click', async () => {
      if (!confirm('저장된 모든 기록과 영수증 사진이 삭제됩니다. 계속할까요?')) return;
      await dbClearRecords();
      await refreshRecords();
      showToast('모든 데이터가 초기화되었습니다.');
    });
  }

  /* -------------------- 초기화 -------------------- */
  async function init() {
    // 저장소 초기화가 지연되거나 실패해도 모든 버튼/화면이 동작하도록 먼저 바인딩 및 렌더링
    bindEvents();
    renderAll();

    const isHttp = location.protocol === 'https:' || location.protocol === 'http:';

    if (isHttp) {
      // PWA manifest 동적 연결 (file:// CORS 오류 방지)
      if (!document.querySelector('link[rel="manifest"]')) {
        const link = document.createElement('link');
        link.rel = 'manifest';
        link.href = './manifest.json';
        document.head.appendChild(link);
      }
      try {
        state.db = await openDB();
        state.storageMode = 'idb';
      } catch (err) {
        console.warn('IndexedDB unavailable, falling back:', err);
        state.db = null;
        state.storageMode = canUseLocalStorage() ? 'localStorage' : 'memory';
      }
    } else {
      // file:// 직접 실행 시 IndexedDB 대기 없이 즉시 호환 저장소 사용
      state.db = null;
      state.storageMode = canUseLocalStorage() ? 'localStorage' : 'memory';
    }

    try {
      const savedName = await dbGetMeta('carName');
      if (savedName) state.carName = savedName;
      await refreshRecords();
    } catch (err) {
      console.error(err);
      showToast('데이터를 불러오는 중 오류가 발생했습니다.');
    }

    if (isHttp && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
