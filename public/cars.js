let DATA = { employees: [], cars: [], parts: [], statuses: [], actions: [], accidentTypes: [], entryTypes: [], totals: {} };
let SELECTED_CAR_ID = null;
let SELECTED_CAR_ACCIDENT_POINT = null;
let CAR_PHOTO_PICKER_KIND = 'carService';
const DEFAULT_CAR_STATUSES = ['На макете','На ремонте','В запасе','Снят с линии','Поставлен обратно','Вышел из строя','Передан в ремонт','Ожидает запчасти','Требует проверки'];
const DEFAULT_CAR_ENTRY_TYPES = ['ТО автомобиля','Ремонт автомобиля','Проверка автомобиля','Плановая чистка'];
const $ = (id) => document.getElementById(id);
const fmt = (v) => v == null || v === '' ? '—' : v;

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2600);
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const type = res.headers.get('content-type') || '';
  const body = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(body.error || body || 'Ошибка запроса');
  return body;
}

function option(select, value, text, selected = false) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  if (selected) o.selected = true;
  select.appendChild(o);
}
function activeRows(arr) { return (arr || []).filter(x => x.active !== false); }
function escapeHtml(s) { return String(s ?? '').replace(/[&<>\"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;','"':'&quot;'}[ch])); }
function escapeAttr(s) { return String(s ?? '').replace(/[&<>\"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;','"':'&quot;'}[ch])); }
function todayISO() { return new Date().toISOString().slice(0, 10); }
function addDays(date, delta) { const d = new Date(date); d.setDate(d.getDate() + delta); return d.toISOString().slice(0, 10); }
function localDateTimeInput(date = new Date()) {
  const d = new Date(date); const pad = n => String(n).padStart(2,'0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function formatDateTime(value) {
  if (!value) return 'никогда';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('ru-RU');
}
function formatQty(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : '0';
}

function carLabel(c) { return `${c.number}`; }
function partLabel(p) { return `${p.article}${p.name ? ' — ' + p.name : ''}`; }
function carPhotoHtml(c, cls = 'carPhotoThumb') {
  return c?.photo_path ? `<img class="${cls}" src="${escapeAttr(c.photo_path)}" alt="${escapeAttr(c.number || 'Автомобиль')}">` : '';
}
function carStatuses() {
  return activeRows(DATA.statuses || []).map(x => x.name).filter(Boolean);
}
function carStatusOptionsHtml(selected) {
  const rows = carStatuses();
  const disabledCurrent = selected && !rows.includes(selected) ? '<option value="" selected disabled>Текущий статус выключен</option>' : '';
  return disabledCurrent + rows.map(s => `<option value="${escapeAttr(s)}" ${String(selected || '') === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('');
}
function carEntryTypes(includeAccident = false) {
  const rows = activeRows(DATA.entryTypes || []).map(x => x.name).filter(Boolean);
  const base = rows.length ? rows : DEFAULT_CAR_ENTRY_TYPES;
  return includeAccident ? Array.from(new Set([...base, 'Авария автомобиля'])) : base.filter(x => x !== 'Авария автомобиля');
}

function findCarByInput(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return null;
  return activeRows(DATA.cars).find(c => {
    const label = carLabel(c).toLowerCase();
    const number = String(c.number || '').trim().toLowerCase();
    return v === label || v === number || label.includes(v);
  }) || null;
}

function fillSelects() {
  const employeeSelect = $('carServiceEmployeeId');
  employeeSelect.innerHTML = '';
  option(employeeSelect, '', 'Выберите сотрудника');
  for (const e of activeRows(DATA.employees)) option(employeeSelect, e.id, e.full_name);
  for (const id of ['carServiceStatus','carAccidentStatus']) {
    const s = $(id); s.innerHTML = '';
    for (const name of carStatuses()) option(s, name, name, name === 'На макете');
  }
  const serviceType = $('carServiceEntryType');
  if (serviceType) {
    serviceType.innerHTML = '';
    for (const name of carEntryTypes(false)) option(serviceType, name, name, name === 'ТО автомобиля');
  }
  for (const id of ['cfEntryType','carStatEntryType']) {
    const select = $(id);
    if (!select) continue;
    const current = select.value;
    select.innerHTML = '';
    option(select, '', 'Все');
    for (const name of carEntryTypes(true)) option(select, name, name, current === name);
  }
  const fCar = $('cfCar'); fCar.innerHTML = ''; option(fCar, '', 'Все');
  for (const c of activeRows(DATA.cars)) option(fCar, c.id, carLabel(c));
  refreshHints();
}

function refreshHints() {
  $('carHints').innerHTML = activeRows(DATA.cars).map(c => `<option value="${escapeAttr(carLabel(c))}"></option>`).join('');
  $('carPartsHints').innerHTML = activeRows(DATA.parts).map(p => `<option value="${escapeAttr(partLabel(p))}"></option>`).join('');
  if ($('carActionHints')) $('carActionHints').innerHTML = activeRows(DATA.actions).map(a => `<option value="${escapeAttr(a.name)}"></option>`).join('');
  if ($('carAccidentTypeHints')) $('carAccidentTypeHints').innerHTML = activeRows(DATA.accidentTypes).map(a => `<option value="${escapeAttr(a.name)}"></option>`).join('');
}

function refreshCarInfo(kind) {
  const input = $(`${kind}CarText`);
  const car = findCarByInput(input.value);
  const info = $(kind === 'carService' ? 'carServiceInfo' : 'carAccidentInfo');
  if (!input.value.trim()) info.innerHTML = 'Автомобиль не выбран';
  else if (car) info.innerHTML = `<div class="carInfoWithPhoto">${carPhotoHtml(car,'carInfoPhoto')}<div><b>Выбранный автомобиль</b><br>Номер: ${fmt(car.number)}<br>Основной маршрут в справочнике: ${fmt(car.section)}<br>Текущий статус: ${fmt(car.current_status)}<br>Комментарий: ${fmt(car.comment)}<br><span class="muted">Маршрут этой записи вводится отдельно в поле рядом.</span></div></div>`;
  else info.innerHTML = `<b>Новый или не найденный автомобиль</b><br>Будет сохранён как номер: ${escapeHtml(input.value.trim())}<br><span class="muted">Маршрут этой записи вводится отдельно и не привязывается жёстко к автомобилю.</span>`;
}

function renderCarPhotoPicker() {
  const grid = $('carPhotoPickerGrid');
  if (!grid) return;
  const q = String($('carPhotoPickerSearch')?.value || '').trim().toLowerCase();
  const rows = activeRows(DATA.cars).filter(c => c.photo_path && (!q || [c.number, c.section, c.comment].some(v => String(v || '').toLowerCase().includes(q))));
  if (!rows.length) {
    grid.innerHTML = '<div class="empty">У активных автомобилей с таким фильтром фотографий нет. Добавьте фото на технической странице.</div>';
    return;
  }
  grid.innerHTML = rows.map(c => `<button class="carPhotoChoice" type="button" data-car-id="${c.id}">
    <img src="${escapeAttr(c.photo_path)}" alt="${escapeAttr(c.number)}">
    <b>${escapeHtml(c.number)}</b>
    <span>${escapeHtml(c.section || 'Маршрут не указан')}</span>
  </button>`).join('');
  grid.querySelectorAll('.carPhotoChoice').forEach(btn => {
    btn.onclick = () => {
      const car = activeRows(DATA.cars).find(c => String(c.id) === String(btn.dataset.carId));
      if (!car) return;
      $(`${CAR_PHOTO_PICKER_KIND}CarText`).value = car.number;
      refreshCarInfo(CAR_PHOTO_PICKER_KIND);
      closeCarPhotoPicker();
    };
  });
}

function openCarPhotoPicker(kind) {
  CAR_PHOTO_PICKER_KIND = kind;
  const picker = $('carPhotoPicker');
  if (!picker) return;
  picker.hidden = false;
  $('carPhotoPickerSearch').value = '';
  renderCarPhotoPicker();
}

function closeCarPhotoPicker() {
  const picker = $('carPhotoPicker');
  if (picker) picker.hidden = true;
}

function setCarAccidentPoint(x, y) {
  SELECTED_CAR_ACCIDENT_POINT = { x: Number(x), y: Number(y) };
  $('carAccidentMapX').value = SELECTED_CAR_ACCIDENT_POINT.x.toFixed(2);
  $('carAccidentMapY').value = SELECTED_CAR_ACCIDENT_POINT.y.toFixed(2);
  renderSingleCarAccidentMarker();
  $('carAccidentMapNote').textContent = `Точка выбрана: X ${SELECTED_CAR_ACCIDENT_POINT.x.toFixed(1)}%, Y ${SELECTED_CAR_ACCIDENT_POINT.y.toFixed(1)}%.`;
}

function clearCarAccidentPoint() {
  SELECTED_CAR_ACCIDENT_POINT = null;
  if ($('carAccidentMapX')) $('carAccidentMapX').value = '';
  if ($('carAccidentMapY')) $('carAccidentMapY').value = '';
  if ($('carAccidentMapMarkers')) $('carAccidentMapMarkers').innerHTML = '';
  if ($('carAccidentMapNote')) $('carAccidentMapNote').textContent = 'Точка на карте не выбрана.';
}

function renderSingleCarAccidentMarker() {
  const box = $('carAccidentMapMarkers');
  if (!box) return;
  box.innerHTML = '';
  if (!SELECTED_CAR_ACCIDENT_POINT) return;
  const m = document.createElement('button');
  m.type = 'button';
  m.className = 'carMapDot selected';
  m.style.left = SELECTED_CAR_ACCIDENT_POINT.x + '%';
  m.style.top = SELECTED_CAR_ACCIDENT_POINT.y + '%';
  m.title = 'Выбранная точка аварии';
  box.appendChild(m);
}

function handleCarAccidentMapClick(ev) {
  const wrap = $('carAccidentMapWrap');
  const rect = wrap.getBoundingClientRect();
  const x = Math.max(0, Math.min(100, (ev.clientX - rect.left) / rect.width * 100));
  const y = Math.max(0, Math.min(100, (ev.clientY - rect.top) / rect.height * 100));
  setCarAccidentPoint(x, y);
}

function renderCarStatsMap(rows) {
  const box = $('carStatsMapMarkers');
  if (!box) return;
  box.innerHTML = '';
  for (const r of rows || []) {
    if (r.accident_map_x == null || r.accident_map_y == null) continue;
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'carMapDot';
    m.style.left = Number(r.accident_map_x) + '%';
    m.style.top = Number(r.accident_map_y) + '%';
    m.title = `${String(r.performed_at || '').slice(0,10)} | ${r.car_number || ''} | ${r.place || r.issue_type || r.reason || 'Авария'}`;
    box.appendChild(m);
  }
  const list = $('carStatsMapList');
  if (!list) return;
  if (!rows || !rows.length) {
    list.innerHTML = '<div class="empty">За выбранный период аварий с отмеченной точкой на карте нет.</div>';
    return;
  }
  list.innerHTML = `<b>Отмечено аварий на карте: ${rows.length}</b>` + rows.slice(0, 15).map(r =>
    `<div class="mapAccidentItem"><b>${escapeHtml(String(r.performed_at || '').slice(0,10))}</b> — ${escapeHtml(r.car_number || 'авто')}<br><span class="muted">${escapeHtml([r.section, r.place, r.issue_type || r.reason].filter(Boolean).join(' | ') || 'Без описания')}</span></div>`
  ).join('') + (rows.length > 15 ? `<div class="muted">Показаны первые 15 записей из ${rows.length}.</div>` : '');
}

function addPartLine(containerId) {
  const box = $(containerId);
  const line = document.createElement('div');
  line.className = 'partLine';
  line.innerHTML = `
    <input class="partText" list="carPartsHints" placeholder="Артикул или название автомобильной запчасти" autocomplete="off">
    <input class="partQty" type="number" min="1" step="1" value="1">
    <input class="partComment" placeholder="Комментарий">
    <button type="button" class="red">×</button>`;
  line.querySelector('button').onclick = () => line.remove();
  box.appendChild(line);
}

function collectParts(containerId) {
  return [...$(containerId).querySelectorAll('.partLine')].map(line => ({
    partText: line.querySelector('.partText').value.trim(),
    qty: Math.max(0, parseInt(line.querySelector('.partQty').value || '0', 10) || 0),
    comment: line.querySelector('.partComment').value.trim(),
  })).filter(p => p.partText && p.qty > 0);
}

function resetForm(formId, carInputId, sectionId, partsBoxId = null) {
  $(formId).reset();
  if ($(formId).querySelector('input[type="date"]')) $(formId).querySelector('input[type="date"]').value = todayISO();
  $(carInputId).value = '';
  $(sectionId).value = '';
  if (partsBoxId) { $(partsBoxId).innerHTML = ''; addPartLine(partsBoxId); }
  if (formId === 'carAccidentForm') clearCarAccidentPoint();
  refreshCarInfo(formId === 'carServiceForm' ? 'carService' : 'carAccident');
}

async function saveCarService(e) {
  e.preventDefault();
  try {
    await api('/api/cars/records', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        performedAt: $('carServicePerformedAt').value,
        employeeId: $('carServiceEmployeeId').value,
        carText: $('carServiceCarText').value,
        section: $('carServiceSection').value,
        entryType: $('carServiceEntryType').value,
        status: $('carServiceStatus').value,
        reason: $('carServiceReason').value,
        actionsText: [$('carServiceActionType')?.value.trim(), $('carServiceActionsText').value.trim()].filter(Boolean).join('\n'),
        comment: $('carServiceComment').value,
        parts: collectParts('carServicePartsBox'),
      })
    });
    toast('ТО автомобиля сохранено');
    resetForm('carServiceForm','carServiceCarText','carServiceSection','carServicePartsBox');
    await loadBootstrap(); await loadCarRecords(); await loadCarStats(); renderCarsList();
  } catch (err) { toast(err.message); }
}

async function saveCarAccident(e) {
  e.preventDefault();
  try {
    await api('/api/cars/records', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        performedAt: $('carAccidentPerformedAt').value,
        carText: $('carAccidentCarText').value,
        section: $('carAccidentSection').value,
        entryType: 'Авария автомобиля',
        status: $('carAccidentStatus').value,
        issueType: $('carAccidentIssueType').value,
        place: '',
        downtime: '',
        reason: $('carAccidentReason').value,
        actionsText: '',
        comment: $('carAccidentComment').value,
        accidentMapX: SELECTED_CAR_ACCIDENT_POINT ? SELECTED_CAR_ACCIDENT_POINT.x : null,
        accidentMapY: SELECTED_CAR_ACCIDENT_POINT ? SELECTED_CAR_ACCIDENT_POINT.y : null,
        parts: [],
      })
    });
    toast('Авария автомобиля сохранена');
    resetForm('carAccidentForm','carAccidentCarText','carAccidentSection');
    await loadBootstrap(); await loadCarRecords(); await loadCarStats(); renderCarsList();
  } catch (err) { toast(err.message); }
}

function carFiltersQuery(prefix = 'cf') {
  const params = new URLSearchParams();
  const from = $(`${prefix}DateFrom`)?.value || $('carStatFrom')?.value || '';
  const to = $(`${prefix}DateTo`)?.value || $('carStatTo')?.value || '';
  if (from) params.set('dateFrom', from);
  if (to) params.set('dateTo', to);
  if (prefix === 'cf') {
    if ($('cfCar').value) params.set('carId', $('cfCar').value);
    if ($('cfEntryType').value) params.set('entryType', $('cfEntryType').value);
    if ($('cfQ').value.trim()) params.set('q', $('cfQ').value.trim());
  } else {
    if ($('carStatSection').value.trim()) params.set('section', $('carStatSection').value.trim());
    if ($('carStatEntryType').value) params.set('entryType', $('carStatEntryType').value);
  }
  return params;
}

async function loadCarRecords() {
  const rows = await api('/api/cars/records?' + carFiltersQuery('cf').toString());
  renderRecordsTable(rows, $('carRecordsTable'), true);
  $('carExportLink').href = '/api/cars/export.csv?' + carFiltersQuery('cf').toString();
}

function renderRecordsTable(rows, table, withActions = false) {
  table.innerHTML = `<thead><tr><th>Дата</th><th>Тип</th><th>Автомобиль</th><th>Статус</th><th>Проблема / причина</th><th>Запчасти</th><th>Место</th>${withActions ? '<th>Действия</th>' : ''}</tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  if (!rows.length) { tbody.innerHTML = `<tr><td colspan="${withActions ? 8 : 7}" class="empty">Записей нет</td></tr>`; return; }
  for (const r of rows) {
    const parts = (r.parts || []).map(p => `<span class="tag">${escapeHtml(p.article)}: ${p.qty} ${escapeHtml(p.unit || 'шт')}</span>`).join('') || '—';
    const tr = document.createElement('tr');
    tr.dataset.id = r.id;
    tr.innerHTML = `
      <td>${fmt(String(r.performed_at || '').slice(0,10))}</td>
      <td><span class="tag ${r.entry_type === 'Авария автомобиля' ? 'red' : 'green'}">${escapeHtml(r.entry_type || '')}</span></td>
      <td><b>${escapeHtml(r.car_number || '')}</b><br><span class="muted">Маршрут: ${escapeHtml(r.section || '—')}</span></td>
      <td>${escapeHtml(r.status || '—')}</td>
      <td>${escapeHtml(r.issue_type || r.reason || '—')}</td>
      <td>${parts}</td>
      <td>${escapeHtml(r.place || '—')}${r.accident_map_x != null && r.accident_map_y != null ? '<br><span class="muted">точка на карте</span>' : ''}</td>
      ${withActions ? `<td class="recordActions"><button class="secondary detailsBtn">Подробнее</button><button class="red deleteBtn">Удалить</button></td>` : ''}`;
    if (withActions) {
      tr.querySelector('.detailsBtn').onclick = () => toggleDetails(tr, r);
      tr.querySelector('.deleteBtn').onclick = () => deleteRecord(r.id);
    }
    tbody.appendChild(tr);
  }
}

function toggleDetails(tr, r) {
  const next = tr.nextElementSibling;
  if (next && next.classList.contains('recordDetailsRow')) { next.remove(); return; }
  const parts = (r.parts || []).map(p => `${escapeHtml(p.article)} ${escapeHtml(p.name || '')}: ${p.qty} ${escapeHtml(p.unit || 'шт')}${p.comment ? ' — ' + escapeHtml(p.comment) : ''}`).join('<br>') || '—';
  const row = document.createElement('tr');
  row.className = 'recordDetailsRow';
  row.innerHTML = `<td colspan="8"><div class="recordDetails">
    <div><b>Дата</b><br>${fmt(String(r.performed_at || '').slice(0,10))}</div>
    <div><b>Сотрудник</b><br>${escapeHtml(r.employee || '—')}</div>
    <div><b>Автомобиль</b><br>${escapeHtml(r.car_number || '—')}<br>Маршрут: ${escapeHtml(r.section || '—')}</div>
    <div><b>Тип / статус</b><br>${escapeHtml(r.entry_type || '—')}<br>${escapeHtml(r.status || '—')}</div>
    <div><b>Типовая проблема</b><br>${escapeHtml(r.issue_type || '—')}</div>
    <div><b>Причина</b><br>${escapeHtml(r.reason || '—')}</div>
    <div><b>Что сделано</b><br>${escapeHtml(r.actions_text || '—')}</div>
    <div><b>Запчасти</b><br>${parts}</div>
    <div><b>Место / простой</b><br>${escapeHtml(r.place || '—')}<br>${escapeHtml(r.downtime || '—')}<br>${r.accident_map_x != null && r.accident_map_y != null ? `Точка карты: ${Number(r.accident_map_x).toFixed(1)}%, ${Number(r.accident_map_y).toFixed(1)}%` : 'Точка карты: —'}</div>
    <div><b>Комментарий</b><br>${escapeHtml(r.comment || '—')}</div>
  </div></td>`;
  tr.after(row);
}

async function deleteRecord(id) {
  if (!confirm('Удалить запись автомобиля?')) return;
  try {
    await api(`/api/cars/records/${id}`, { method: 'DELETE' });
    toast('Запись удалена');
    await loadCarRecords(); await loadCarStats(); if (SELECTED_CAR_ID) await openCar(SELECTED_CAR_ID);
  } catch (err) { toast(err.message); }
}

function renderCarsList() {
  const q = String($('carSearch')?.value || '').toLowerCase().trim();
  const rows = activeRows(DATA.cars).filter(c => !q || [carLabel(c), c.section, c.current_status, c.comment].some(v => String(v || '').toLowerCase().includes(q)));
  const table = $('carsListTable');
  table.innerHTML = `<thead><tr><th>Автомобиль</th><th>Статус</th><th></th></tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="3" class="empty">Автомобилей нет</td></tr>'; return; }
  for (const c of rows) {
    const tr = document.createElement('tr');
    if (c.id === SELECTED_CAR_ID) tr.className = 'selectedTrainRow';
    tr.innerHTML = `<td><div class="carListIdentity">${carPhotoHtml(c)}<div><b>${escapeHtml(c.number)}</b><br><span class="muted">Основной маршрут: ${escapeHtml(c.section || '—')}</span></div></div></td>
      <td><select class="carStatusSelect">${carStatusOptionsHtml(c.current_status)}</select></td>
      <td><button class="primary openCarBtn">Открыть</button></td>`;
    tr.querySelector('.openCarBtn').onclick = (ev) => { ev.stopPropagation(); openCar(c.id); };
    tr.onclick = (ev) => {
      if (ev.target.closest('select') || ev.target.closest('button')) return;
      openCar(c.id);
    };
    tr.querySelector('.carStatusSelect').onchange = async (ev) => {
      ev.stopPropagation();
      try {
        await api(`/api/cars/${c.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentStatus: ev.target.value }) });
        c.current_status = ev.target.value;
        toast('Статус автомобиля изменён');
        if (SELECTED_CAR_ID === c.id) await openCar(c.id);
        await loadCarStats();
      } catch (err) { toast(err.message); }
    };
    tbody.appendChild(tr);
  }
}

async function openCar(id) {
  SELECTED_CAR_ID = Number(id);
  const data = await api(`/api/cars/${id}/summary`);
  const c = data.car;
  $('selectedCarInfo').innerHTML = `<div class="carInfoWithPhoto">${carPhotoHtml(c,'carProfilePhoto')}<div><b>${escapeHtml(c.number)}</b><br>Основной маршрут: ${fmt(c.section)}<br>Статус: ${fmt(c.current_status)}<br>Комментарий: ${fmt(c.comment)}</div></div>`;
  $('carTotal').textContent = data.summary.total_records ?? 0;
  $('carServices').textContent = data.summary.services ?? 0;
  $('carAccidents').textContent = data.summary.accidents ?? 0;
  $('carLastService').textContent = data.summary.last_service ? String(data.summary.last_service).slice(0,10) : '—';
  $('carPartsUsage').innerHTML = data.partUsage.length ? data.partUsage.map(p => `<div class="barRow"><b>${escapeHtml(p.article)}</b><div class="bar"><i style="width:${Math.min(100, Number(p.used_qty)*8)}%"></i></div><span>${p.used_qty} ${escapeHtml(p.unit || 'шт')}</span></div>`).join('') : '<div class="empty">Запчастей не было</div>';
  $('carComments').innerHTML = data.comments.length ? data.comments.map(c => `<div class="commentItem"><b>${String(c.created_at || '').slice(0,10)}</b><p>${escapeHtml(c.comment)}</p></div>`).join('') : '<div class="empty">Комментариев нет</div>';
  renderRecordsTable(data.history, $('carHistoryTable'), false);
  renderCarsList();
}

async function saveCarComment() {
  if (!SELECTED_CAR_ID) return toast('Сначала откройте автомобиль');
  const comment = $('carCommentText').value.trim();
  if (!comment) return toast('Комментарий пустой');
  try {
    await api(`/api/cars/${SELECTED_CAR_ID}/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment }) });
    $('carCommentText').value = '';
    toast('Комментарий сохранён');
    await openCar(SELECTED_CAR_ID);
  } catch (err) { toast(err.message); }
}

function applyCarStatsPeriod() {
  const v = $('carStatPeriod').value;
  const today = todayISO();
  if (v === 'all') { $('carStatFrom').value = ''; $('carStatTo').value = ''; }
  else if (v === 'manual') { return; }
  else if (v === 'month') { $('carStatFrom').value = today.slice(0,8) + '01'; $('carStatTo').value = today; }
  else { $('carStatFrom').value = addDays(today, -Number(v) + 1); $('carStatTo').value = today; }
}

function statParams() { return carFiltersQuery('stat'); }
async function loadCarStats() {
  const params = statParams();
  const data = await api('/api/cars/stats?' + params.toString());
  $('carStTotal').textContent = data.totals.total_records ?? 0;
  $('carStServices').textContent = data.totals.services ?? 0;
  $('carStAccidents').textContent = data.totals.accidents ?? 0;
  const fleet = data.fleetCurrent || {};
  $('carFleetOnLayout').textContent = fleet.on_layout ?? 0;
  $('carFleetReserve').textContent = fleet.reserve ?? 0;
  $('carFleetMaintenance').textContent = fleet.maintenance ?? 0;
  renderBars('carStatProblemCars', data.problemCars, r => `${r.number}${r.section ? ' — ' + r.section : ''}`, 'records_count');
  renderBars('carStatReasons', data.reasons, r => r.name, 'records_count');
  renderBars('carStatStatuses', data.statuses, r => r.name, 'records_count');
  renderBars('carStatPlaces', data.places, r => r.name, 'records_count');
  const s = data.partUsageSummary || {};
  $('carPartsPositions').textContent = s.part_positions ?? 0;
  $('carPartsTotalUsed').textContent = s.total_used_qty ?? 0;
  $('carPartsRecords').textContent = s.records_with_parts ?? 0;
  $('carPartsLowStock').textContent = s.low_stock_count ?? 0;
  renderPartsStats(data.partUsageDetailed || []);
  await loadCarAccidentMap();
  $('carPartsExcelLink').href = '/api/cars-parts-usage.xls?' + params.toString();
  await loadCarPendingWriteoff();
  setTimeout(() => { window.refreshExpandableCards && window.refreshExpandableCards(); }, 80);
}

function renderBars(id, rows, labelFn, valueField) {
  const box = $(id);
  const max = Math.max(1, ...rows.map(r => Number(r[valueField]) || 0));
  box.innerHTML = rows.length ? rows.map(r => {
    const val = Number(r[valueField]) || 0;
    return `<div class="barRow"><b>${escapeHtml(labelFn(r) || 'Не указано')}</b><div class="bar"><i style="width:${Math.max(5, val / max * 100)}%"></i></div><span>${val}</span></div>`;
  }).join('') : '<div class="empty">Нет данных</div>';
}

function renderPartsStats(rows) {
  const table = $('carPartsStatsTable');
  table.innerHTML = `<thead><tr><th>Артикул</th><th>Название</th><th>Израсходовано</th><th>Записей</th><th>Автомобилей</th><th>Последнее</th><th>Остаток</th><th>Где использовалась</th></tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="8" class="empty">Нет данных</td></tr>'; return; }
  for (const r of rows) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><b>${escapeHtml(r.article)}</b></td><td>${escapeHtml(r.name || '')}</td><td>${r.used_qty} ${escapeHtml(r.unit || 'шт')}</td><td>${r.records_count}</td><td>${r.cars_count}</td><td>${r.last_used_at ? String(r.last_used_at).slice(0,10) : '—'}</td><td>${r.balance ?? '—'}</td><td>${escapeHtml(r.cars || '')}</td>`;
    tbody.appendChild(tr);
  }
}


function renderCarPendingWriteoffTable(rows) {
  const table = $('carPendingWriteoffTable');
  if (!table) return;
  if (!rows || !rows.length) {
    table.innerHTML = '<tr><td class="empty">После последнего списания новых использованных запчастей нет</td></tr>';
    return;
  }
  table.innerHTML = `<thead><tr><th>Артикул</th><th>Название</th><th>Количество</th><th>Ед.</th><th>Записей</th><th>Последнее внесение</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${escapeHtml(r.article)}</b></td><td>${escapeHtml(r.name || '')}</td><td><b>${formatQty(r.qty)}</b></td><td>${escapeHtml(r.unit || 'шт')}</td><td>${r.records_count || 0}</td><td>${formatDateTime(r.last_recorded_at)}</td></tr>`).join('')}</tbody>`;
}
async function loadCarPendingWriteoff() {
  const data = await api('/api/parts-writeoff/pending?scope=car');
  $('carLastWriteoff').textContent = formatDateTime(data.lastWriteoffAt);
  renderCarPendingWriteoffTable(data.rows || []);
}
async function performCarWriteoff() {
  const input = $('carWriteoffAt');
  if (!input.value) return toast('Укажите дату и время списания');
  const date = new Date(input.value);
  if (Number.isNaN(date.getTime())) return toast('Некорректная дата списания');
  if (!confirm('Зафиксировать списание автомобильных запчастей?')) return;
  await api('/api/parts-writeoff', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ scope:'car', writtenOffAt:date.toISOString() }) });
  toast('Списание зафиксировано');
  input.value = localDateTimeInput();
  await loadCarPendingWriteoff();
}

async function loadCarAccidentMap() {
  const params = statParams();
  const rows = await api('/api/cars/accident-map?' + params.toString());
  renderCarStatsMap(rows);
}

async function loadBootstrap() {
  DATA = await api('/api/cars/bootstrap');
  $('dbStatus').textContent = 'База подключена'; $('dbStatus').className = 'brandChip ok';
  $('totalRecords').textContent = `Записей авто: ${DATA.totals.records || 0}`;
  fillSelects();
}

function bindEvents() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = async () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.remove('active'));
    document.querySelectorAll('.screen').forEach(x => x.classList.remove('active'));
    b.classList.add('active'); $(b.dataset.tab).classList.add('active');
    if (b.dataset.tab === 'carsList') {
      if (!SELECTED_CAR_ID) {
        const first = activeRows(DATA.cars)[0];
        if (first) await openCar(first.id);
      } else {
        renderCarsList();
      }
    }
    if (b.dataset.tab === 'carJournal') await loadCarRecords();
    if (b.dataset.tab === 'carStats') await loadCarStats();
  });
  $('carServiceForm').onsubmit = saveCarService;
  $('carAccidentForm').onsubmit = saveCarAccident;
  $('carServiceAddPartBtn').onclick = () => addPartLine('carServicePartsBox');
  $('carApplyFilters').onclick = loadCarRecords;
  $('carSearch').oninput = renderCarsList;
  $('saveCarComment').onclick = saveCarComment;
  $('carStatPeriod').onchange = () => { applyCarStatsPeriod(); loadCarStats(); };
  $('loadCarStats').onclick = loadCarStats;
  if ($('carWriteoffBtn')) $('carWriteoffBtn').onclick = performCarWriteoff;
  $('carAccidentMapWrap').onclick = handleCarAccidentMapClick;
  $('clearCarAccidentPoint').onclick = clearCarAccidentPoint;
  if ($('carServiceFindByPhoto')) $('carServiceFindByPhoto').onclick = () => openCarPhotoPicker('carService');
  if ($('carAccidentFindByPhoto')) $('carAccidentFindByPhoto').onclick = () => openCarPhotoPicker('carAccident');
  if ($('closeCarPhotoPicker')) $('closeCarPhotoPicker').onclick = closeCarPhotoPicker;
  if ($('carPhotoPickerSearch')) $('carPhotoPickerSearch').oninput = renderCarPhotoPicker;
  if ($('carPhotoPicker')) $('carPhotoPicker').onclick = (e) => { if (e.target === $('carPhotoPicker')) closeCarPhotoPicker(); };
  for (const kind of ['carService','carAccident']) {
    $(`${kind}CarText`).addEventListener('input', () => refreshCarInfo(kind));
    $(`${kind}CarText`).addEventListener('change', () => refreshCarInfo(kind));
  }
}

async function init() {
  bindEvents();
  $('carServicePerformedAt').value = todayISO();
  $('carAccidentPerformedAt').value = todayISO();
  if ($('carWriteoffAt')) $('carWriteoffAt').value = localDateTimeInput();
  addPartLine('carServicePartsBox');
  applyCarStatsPeriod();
  try {
    await api('/api/health');
    await loadBootstrap();
    await loadCarRecords();
    renderCarsList();
    await loadCarStats();
  } catch (err) {
    $('dbStatus').textContent = 'База недоступна'; $('dbStatus').className = 'brandChip bad'; toast(err.message);
  }
}

init();
