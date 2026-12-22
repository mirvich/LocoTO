let DATA = null;
let SELECTED_ACCIDENT_BLOCK = null;
let SELECTED_ACCIDENT_TURNOUT = null;
let accidentDiagram = null;
let accidentDiagramSection = '';
let accidentSectionPinned = false;
let SELECTED_TRAIN_ID = null;





const RAIL_SECTIONS=LocoRailLayout.sections;

const LOCO_STATUS_OPTIONS = [
  'На макете',
  'На ремонте',
  'В запасе',
  'Снят с линии',
  'Ожидает запчасти',
  'Вышел из строя',
  'Требует проверки'
];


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

function activeRows(arr) {
  return arr.filter(x => x.active !== false);
}

function fillSelect(select, rows, valueField, textFn, emptyText) {
  select.innerHTML = '';
  if (emptyText) option(select, '', emptyText);
  for (const r of activeRows(rows)) option(select, r[valueField], textFn(r));
}

function byName(rows, name) {
  return activeRows(rows).find(x => String(x.name || '').trim().toLowerCase() === String(name).trim().toLowerCase());
}

function todayISO() {
  return LocoUE.today();
}

function addDays(date, delta) {
  const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+delta);
  return d.toISOString().slice(0,10);
}

function localDateTimeInput(date = new Date()) {
  const d = new Date(date);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(value) {
  if (!value) return 'никогда';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('ru-RU');
}

function setDefaults() {
  $('servicePerformedAt').valueAsDate = new Date();
  $('accidentPerformedAt').valueAsDate = new Date();
  if ($('railWriteoffAt')) $('railWriteoffAt').value = localDateTimeInput();
  applyStatsPeriod();
}

function normalizeLocoNumberInput(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const parts = text.split(/\s+[—-]\s+/).map(x => x.trim()).filter(Boolean);
  return parts[0] || text;
}

function locoHintText(r) {
  return [r.model, r.section].filter(Boolean).join(' / ');
}

function findLocoByInput(value) {
  const v = normalizeLocoNumberInput(value).toLowerCase();
  if (!v) return null;
  return activeRows(DATA.locomotives).find(l => {
    const number = String(l.number || '').trim().toLowerCase();
    return v === number;
  }) || null;
}

function selectedLoco(kind) {
  return findLocoByInput($(`${kind}LocomotiveText`).value);
}

function commitLocoNumber(kind) {
  const input = $(`${kind}LocomotiveText`);
  const loco = findLocoByInput(input.value);
  input.value = loco ? String(loco.number || '').trim() : normalizeLocoNumberInput(input.value);
  refreshLocoInfo(kind);
}

function refreshLocosHints() {
  const dl = $('locosHints');
  if (!dl) return;
  dl.innerHTML = activeRows(DATA.locomotives).map(l => {
    const number = String(l.number || '').trim();
    const label = locoHintText(l);
    return `<option value="${escapeAttr(number)}" label="${escapeAttr(label)}"></option>`;
  }).join('');
}

function refreshLocoInfo(kind) {
  const input = $(`${kind}LocomotiveText`);
  const loco = findLocoByInput(input.value);
  $(`${kind}Model`).value = loco?.model || '';
  $(`${kind}Section`).value = loco?.section || '';
  if (kind === 'accident') {
    const normalized = normalizeSection(loco?.section || '');
    if (normalized && !accidentSectionPinned && $('accidentMapSection').value !== normalized) {
      $('accidentMapSection').value = normalized;
      SELECTED_ACCIDENT_BLOCK = null;
      SELECTED_ACCIDENT_TURNOUT = null;
    }
    refreshAccidentMap();
  }
  const box = $(`${kind}SelectedLocoInfo`);
  if (!input.value.trim()) {
    box.innerHTML = 'Локомотив не выбран';
  } else if (loco) {
    box.innerHTML = `
      <b>Выбранный локомотив</b><br>
      Номер: ${fmt(loco.number)}<br>
      Модель: ${fmt(loco.model)}<br>
      Секция: ${fmt(loco.section)}<br>
      Текущий статус: ${fmt(loco.current_status)}<br>
      Комментарий: ${fmt(loco.comment)}
    `;
  } else {
    box.innerHTML = `
      <b>Новый или не найденный локомотив</b><br>
      Будет сохранён как номер: ${escapeAttr(normalizeLocoNumberInput(input.value))}<br>
      Модель и секцию можно будет заполнить на технической странице.
    `;
  }
}

function renderActionChecks() {
  const box = $('serviceActionBox');
  box.innerHTML = '';
  for (const a of activeRows(DATA.actions)) {
    const label = document.createElement('label');
    label.className = 'check';
    label.innerHTML = `<input type="checkbox" value="${a.id}"><span>${a.name}</span>`;
    box.appendChild(label);
  }
  if (!activeRows(DATA.actions).length) box.innerHTML = '<div class="empty">Типовые работы не заполнены</div>';
}

function partLabel(p) {
  return `${p.article}${p.name ? ' — ' + p.name : ''}`;
}

function refreshPartsHints() {
  const dl = $('partsHints');
  dl.innerHTML = activeRows(DATA.parts).map(p => `<option value="${escapeAttr(partLabel(p))}"></option>`).join('');
}

function escapeAttr(s) {
  return String(s ?? '').replace(/[&<>\"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[ch]));
}

function normalizeSection(value) { return LocoRailMap.normalizeSection(value); }

function clearAccidentLocation() {
  SELECTED_ACCIDENT_BLOCK = null;
  SELECTED_ACCIDENT_TURNOUT = null;
  updateAccidentSelection();
}

function selectAccidentBlock(block) {
  SELECTED_ACCIDENT_BLOCK = block;
  updateAccidentSelection();
}

function selectAccidentTurnout(turnout) {
  SELECTED_ACCIDENT_TURNOUT = turnout;
  updateAccidentSelection();
}

function refreshAccidentMap() {
  const section = $('accidentMapSection').value || normalizeSection($('accidentSection').value);
  const map = $('accidentMap');
  if (section === accidentDiagramSection && accidentDiagram) return updateAccidentSelection();
  accidentDiagramSection = section;
  const board = LocoRailLayout.layouts[section];
  for (const [id, items, empty] of [
    ['accidentBlock', board?.blocks, 'Не выбран'],
    ['accidentTurnout', board?.turnouts, 'Не выбрана'],
  ]) {
    const select = $(id);
    const sorted = [...(items || [])].sort((a,b) => a.name.localeCompare(b.name, 'ru', {numeric:true}));
    select.replaceChildren(new Option(empty,''), ...sorted.map(item => new Option(item.name,item.id)));
    select.disabled = !board;
  }
  if (!board) {
    accidentDiagram = null;
    map.className = 'mapArea emptyMap';
    map.textContent = 'Выберите секцию или локомотив с указанной секцией';
    clearAccidentLocation();
    return;
  }
  accidentDiagram = LocoRailDiagram.render(map,section,{
    onBlock: block => selectAccidentBlock(LocoRailLayout.block(block.id)),
    onTurnout: turnout => selectAccidentTurnout(LocoRailLayout.turnout(turnout.id)),
  });
  updateAccidentSelection();
}

function updateAccidentSelection() {
  if (SELECTED_ACCIDENT_BLOCK?.section !== accidentDiagramSection) SELECTED_ACCIDENT_BLOCK = null;
  if (SELECTED_ACCIDENT_TURNOUT?.section !== accidentDiagramSection) SELECTED_ACCIDENT_TURNOUT = null;
  const block = SELECTED_ACCIDENT_BLOCK, turnout = SELECTED_ACCIDENT_TURNOUT;
  $('accidentBlock').value = block?.id || '';
  $('accidentTurnout').value = turnout?.id || '';
  $('clearAccidentLocation').disabled = !block && !turnout;
  accidentDiagram?.select(block?.id,turnout?.id);
  $('accidentMapNote').textContent = [block && 'Блок: '+block.name,turnout && 'Стрелка: '+turnout.name]
    .filter(Boolean).join(' · ') || 'Место не выбрано';
}

function findPartByInput(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return null;
  return activeRows(DATA.parts).find(p => {
    const article = String(p.article || '').trim().toLowerCase();
    const name = String(p.name || '').trim().toLowerCase();
    const label = partLabel(p).trim().toLowerCase();
    return v === article || v === label || (name && v === name);
  }) || null;
}

function partLine(partText = '', qty = 1, comment = '') {
  const div = document.createElement('div');
  div.className = 'partLine';
  div.innerHTML = `
    <input class="partText" list="partsHints" placeholder="Начните вводить артикул или название" value="${escapeAttr(partText)}">
    <input class="partQty" type="number" min="0.01" step="0.01" value="${qty}">
    <input class="partComment" placeholder="Комментарий" value="${escapeAttr(comment)}">
    <button type="button" class="red removePart">Убрать</button>
  `;
  div.querySelector('.removePart').onclick = () => div.remove();
  return div;
}

function addPartLine(boxId) {
  $(boxId).appendChild(partLine());
}

function initControls() {
  fillSelect($('serviceEmployeeId'), DATA.employees, 'id', r => r.full_name);

  refreshLocosHints();
  // Локомотив больше не подставляется автоматически: сотрудник вводит его сам.

  const serviceTypes = activeRows(DATA.entryTypes).filter(x => String(x.name).trim().toLowerCase() !== 'авария');
  fillSelect($('serviceEntryTypeId'), serviceTypes, 'id', r => r.name);
  const defaultService = byName(serviceTypes, 'ТО локомотива') || serviceTypes[0];
  if (defaultService) $('serviceEntryTypeId').value = defaultService.id;

  fillSelect($('serviceStatusId'), DATA.statuses, 'id', r => r.name);
  fillSelect($('accidentStatusId'), DATA.statuses, 'id', r => r.name);
  fillSelect($('accidentTypeId'), DATA.accidentTypes || [], 'id', r => r.name, 'Не выбрано');
  const serviceStatus = byName(DATA.statuses, 'Закрыто') || byName(DATA.statuses, 'Вернуть на макет');
  if (serviceStatus) $('serviceStatusId').value = serviceStatus.id;
  const accidentStatus = byName(DATA.statuses, 'Снят с линии') || byName(DATA.statuses, 'В ремонте');
  if (accidentStatus) $('accidentStatusId').value = accidentStatus.id;

  fillSelect($('fLocomotive'), DATA.locomotives, 'id', r => `${r.number} — ${r.model || ''}`, 'Все');
  fillSelect($('fEntryType'), DATA.entryTypes, 'id', r => r.name, 'Все');
  fillSelect($('fAccidentType'), DATA.accidentTypes || [], 'id', r => r.name, 'Все аварии');
  if ($('statMapAccidentType')) fillSelect($('statMapAccidentType'), DATA.accidentTypes || [], 'id', r => r.name, 'Все аварии');
  fillSelect($('statEntryType'), DATA.entryTypes, 'id', r => r.name, 'Все типы');
  if ($('statAccidentType')) fillSelect($('statAccidentType'), DATA.accidentTypes || [], 'id', r => r.name, 'Все аварии');

  const sections = [...new Set([...RAIL_SECTIONS,...activeRows(DATA.locomotives).map(l => normalizeSection(l.section)||String(l.section||'').trim()).filter(Boolean)])].sort();
  $('statSection').innerHTML = '<option value="">Все секции</option>' + sections.map(s => `<option value="${escapeAttr(s)}">${escapeAttr(s)}</option>`).join('');
  $('fSection').innerHTML = '<option value="">Все секции</option>' + sections.map(s => `<option value="${escapeAttr(s)}">${escapeAttr(s)}</option>`).join('');
  if ($('statMapSection')) $('statMapSection').innerHTML = '<option value="">Все секции</option>' + sections.map(s => `<option value="${escapeAttr(s)}">${escapeAttr(s)}</option>`).join('');
  fillTrainSectionFilter();

  renderActionChecks();
  refreshPartsHints();
  renderTrainList();
  addPartLine('servicePartsBox');
  refreshLocoInfo('service');
  refreshLocoInfo('accident');
  refreshAccidentMap();
}


function collectParts(boxId) {
  return [...$(boxId).querySelectorAll('.partLine')].map(line => {
    const text = line.querySelector('.partText').value.trim();
    const part = findPartByInput(text);
    return {
      partId: part?.id || null,
      article: text,
      qty: Number(line.querySelector('.partQty').value || 0),
      comment: line.querySelector('.partComment').value.trim(),
    };
  }).filter(x => x.article && x.qty > 0);
}

function checkedActionIds() {
  return [...$('serviceActionBox').querySelectorAll('input:checked')].map(x => Number(x.value));
}

function checkedActionNames() {
  return [...$('serviceActionBox').querySelectorAll('input:checked')].map(x => x.closest('label').innerText.trim());
}

async function submitService(e) {
  e.preventDefault();
  const actionNames = checkedActionNames();
  const customText = $('serviceActionsText').value.trim();
  const actionsText = [actionNames.join(', '), customText].filter(Boolean).join(customText && actionNames.length ? '. ' : '');
  const body = {
    performedAt: $('servicePerformedAt').value,
    entryKind:'service',
    employeeId: Number($('serviceEmployeeId').value),
    locomotiveId: selectedLoco('service')?.id || null,
    locomotiveText: selectedLoco('service')?.number || normalizeLocoNumberInput($('serviceLocomotiveText').value),
    entryTypeId: Number($('serviceEntryTypeId').value),
    statusId: Number($('serviceStatusId').value),
    reason: $('serviceReason').value.trim(),
    actionsText,
    actionIds: checkedActionIds(),
    parts: collectParts('servicePartsBox'),
    block: '',
    downtime: '',
    comment: $('serviceComment').value.trim(),
    isFullService: $('serviceIsFull').checked,
  };
  await saveRecord(body, 'ТО сохранено в PostgreSQL', 'serviceForm', 'servicePartsBox');
  refreshLocoInfo('service');
}

async function submitAccident(e) {
  e.preventDefault();
  const accidentType = byName(DATA.entryTypes, 'Авария');
  if(!accidentType) return toast('Добавьте активный тип записи «Авария» на технической странице. Авария не сохранена.');
  const body = {
    performedAt: $('accidentPerformedAt').value,
    entryKind:'accident',
    accidentMapSection:$('accidentMapSection').value || normalizeSection($('accidentSection').value) || null,
    locomotiveId: selectedLoco('accident')?.id || null,
    locomotiveText: selectedLoco('accident')?.number || normalizeLocoNumberInput($('accidentLocomotiveText').value),
    entryTypeId: accidentType ? accidentType.id : null,
    statusId: Number($('accidentStatusId').value),
    accidentTypeId: $('accidentTypeId').value ? Number($('accidentTypeId').value) : null,
    reason: $('accidentReason').value.trim(),
    actionsText: $('accidentActionsText').value.trim(),
    actionIds: [],
    parts: [],
    blockId: SELECTED_ACCIDENT_BLOCK?.id || null,
    turnoutId: SELECTED_ACCIDENT_TURNOUT?.id || null,
    downtime: Number($('accidentDowntime').value || 0) > 0 ? `${Number($('accidentDowntime').value)} мин` : '',
    comment: $('accidentComment').value.trim(),
  };
  await saveRecord(body, 'Авария сохранена в PostgreSQL', 'accidentForm', null);
  refreshLocoInfo('accident');
}

async function saveRecord(body, message, formId, partsBoxId) {
  await api('/api/records', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  toast(message);
  $(formId).reset();
  if (partsBoxId) {
    $(partsBoxId).innerHTML = '';
    addPartLine(partsBoxId);
  }
  if (formId === 'accidentForm') {
    accidentSectionPinned = false;
    clearAccidentLocation();
    refreshAccidentMap();
  }
  setDefaults();
  await reloadBootstrapLight();
  await loadJournal();
  await loadStats();
}

async function reloadBootstrapLight() {
  DATA = await api('/api/bootstrap');
  $('totalRecords').textContent = `Записей: ${DATA.totals.records}`;
  refreshLocosHints();
  refreshPartsHints();
  fillSelect($('fLocomotive'), DATA.locomotives, 'id', r => `${r.number} — ${r.model || ''}`, 'Все');
  fillTrainSectionFilter();
  renderTrainList();
}

function fillTrainSectionFilter() {
  const sel = $('trainSectionFilter');
  if (!sel || !DATA) return;
  const current = sel.value || '';
  const sections = [...new Set([...RAIL_SECTIONS,...activeRows(DATA.locomotives).map(l => normalizeSection(l.section)||String(l.section||'').trim()).filter(Boolean)])].sort();
  sel.innerHTML = '<option value="">Все секции</option>' + sections.map(s => `<option value="${escapeAttr(s)}">${escapeAttr(s)}</option>`).join('');
  if (sections.includes(current)) sel.value = current;
}

function currentStatusValue(loco) {
  return loco.current_status || 'Не указан';
}

function statusSelectHtml(selected) {
  const values = [...new Set(activeRows(DATA.statuses).map(s => s.name).filter(Boolean))];
  const selectedActive = values.includes(selected);
  const disabledCurrent = selected && !selectedActive ? '<option value="" selected disabled>Текущий статус выключен</option>' : '';
  return disabledCurrent + values.map(v => `<option value="${escapeAttr(v)}" ${v === selected ? 'selected' : ''}>${escapeAttr(v)}</option>`).join('');
}

function renderTrainList() {
  const table = $('trainListTable');
  if (!table || !DATA) return;
  const q = String($('trainSearch')?.value || '').trim().toLowerCase();
  const sectionFilter = String($('trainSectionFilter')?.value || '').trim();
  let rows = activeRows(DATA.locomotives);
  if (sectionFilter) rows = rows.filter(l => String(l.section || '') === sectionFilter);
  if (q) {
    rows = rows.filter(l => [l.number, l.model, l.section, l.current_status, l.comment].some(v => String(v || '').toLowerCase().includes(q)));
  }
  if (!rows.length) {
    table.innerHTML = '<tr><td class="empty">Локомотивы не найдены</td></tr>';
    return;
  }
  table.innerHTML = `
    <thead><tr><th>Поезд</th><th>Статус</th><th></th></tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  for (const l of rows) {
    const tr = document.createElement('tr');
    tr.className = Number(l.id) === Number(SELECTED_TRAIN_ID) ? 'selectedTrainRow' : '';
    const selected = currentStatusValue(l);
    tr.innerHTML = `
      <td><b>${fmt(l.number)}</b><br><span class="muted">${fmt(l.model)} / ${fmt(l.section)}</span></td>
      <td><select class="locoStatusSelect" data-id="${l.id}">${statusSelectHtml(selected)}</select></td>
      <td><button type="button" class="secondary openTrainBtn" data-id="${l.id}">Открыть</button></td>
    `;
    tbody.appendChild(tr);
  }
  table.querySelectorAll('.locoStatusSelect').forEach(sel => {
    sel.onchange = (ev) => {
      ev.stopPropagation();
      updateLocoCurrentStatus(Number(sel.dataset.id), sel.value);
    };
  });
  table.querySelectorAll('.openTrainBtn').forEach(btn => {
    btn.onclick = () => loadTrainDetails(Number(btn.dataset.id));
  });
  table.querySelectorAll('tbody tr').forEach(tr => {
    tr.onclick = (ev) => {
      if (ev.target.closest('select') || ev.target.closest('button')) return;
      const btn = tr.querySelector('.openTrainBtn');
      if (btn) loadTrainDetails(Number(btn.dataset.id));
    };
  });
}

async function updateLocoCurrentStatus(id, status) {
  await api(`/api/locomotives/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentStatus: status }),
  });
  const loco = DATA.locomotives.find(l => l.id === id);
  if (loco) loco.current_status = status;
  toast('Статус поезда обновлён');
  renderTrainList();
  refreshLocoInfo('service');
  refreshLocoInfo('accident');
  if (Number(SELECTED_TRAIN_ID) === Number(id)) await loadTrainDetails(id);
  await loadStats();
}

function recordDetailsHtml(r) {
  const parts = (r.parts || []).map(p => `${p.article}${p.name ? ' — ' + p.name : ''}: ${p.qty} ${p.unit || 'шт'}${p.comment ? ' (' + p.comment + ')' : ''}`).join('<br>') || '—';
  const actions = (r.actions || []).map(a => a.name).join('<br>') || '—';
  const reasonText = [r.accident_type, r.reason].filter(Boolean).join(r.accident_type && r.reason ? ': ' : '') || '—';
  return `
    <div class="recordDetails">
      <div><b>Дата:</b> ${fmt(String(r.performed_at).slice(0,10))}</div>
      <div><b>Локомотив:</b> ${fmt(r.loco_number)} — ${fmt(r.model)} — ${fmt(r.section)}</div>
      <div><b>Тип:</b> ${fmt(r.entry_type)}${r.is_full_service ? ' <span class="tag green">Полное ТО</span>' : ''} / <b>статус:</b> ${fmt(r.status)}</div>
      <div><b>Сотрудник:</b> ${fmt(r.employee)}</div>
      <div><b>Причина / типовая авария:</b><br>${reasonText}</div>
      <div><b>Типовые работы:</b><br>${actions}</div>
      <div><b>Что сделано подробно:</b><br>${fmt(r.actions_text)}</div>
      <div><b>Запчасти:</b><br>${parts}</div>
      <div><b>Место / блок:</b> ${escapeAttr(fmt(r.block))}${turnoutLink(r)}</div>
      <div><b>Координаты карты:</b> ${r.accident_map_x != null && r.accident_map_y != null ? `${r.accident_map_x}, ${r.accident_map_y}` : '—'}</div>
      <div><b>Время простоя:</b> ${fmt(r.downtime)}</div>
      <div><b>Комментарий:</b><br>${fmt(r.comment)}</div>
      <div><b>Источник:</b> ${fmt(r.source_sheet)} ${r.source_row ? 'строка ' + r.source_row : ''}</div>
    </div>
  `;
}

function toggleRecordDetails(rowEl, record) {
  const next = rowEl.nextElementSibling;
  if (next && next.classList.contains('recordDetailsRow')) {
    next.remove();
    return;
  }
  document.querySelectorAll('.recordDetailsRow').forEach(x => x.remove());
  const detail = document.createElement('tr');
  detail.className = 'recordDetailsRow';
  detail.innerHTML = `<td colspan="9">${recordDetailsHtml(record)}</td>`;
  rowEl.after(detail);
}

async function deleteRecord(id) {
  if (!confirm('Удалить эту запись из журнала? Это действие нельзя отменить.')) return;
  await api(`/api/records/${id}`, { method: 'DELETE' });
  toast('Запись удалена');
  await reloadBootstrapLight();
  await loadJournal();
  await loadStats();
  if (SELECTED_TRAIN_ID) await loadTrainDetails(SELECTED_TRAIN_ID);
}

function turnoutLink(row) {
  const turnout = LocoRailLayout.turnout(row.rail_turnout_id);
  return turnout ? '<br><a href="/rail-turnouts.html?turnout=' + encodeURIComponent(turnout.id) +
    '">Стрелка ' + escapeAttr(turnout.name) + '</a>' : '';
}

function renderRecords(rows) {
  const table = $('recordsTable');
  if (!rows.length) {
    table.innerHTML = '<tr><td class="empty">Записей не найдено</td></tr>';
    return;
  }
  table.innerHTML = `
    <thead><tr>
      <th>Дата</th><th>Локомотив</th><th>Тип / статус</th><th>Сотрудник</th><th>Причина</th><th>Что сделано</th><th>Запчасти</th><th>Место / простой</th><th>Действия</th>
    </tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  for (const r of rows) {
    const parts = (r.parts || []).map(p => `<span class="tag">${p.article}: ${p.qty} ${p.unit || 'шт'}</span>`).join('') || '<span class="muted">—</span>';
    const isAccident = r.entry_type === 'Авария';
    const reasonText = [r.accident_type, r.reason].filter(Boolean).join(r.accident_type && r.reason ? ': ' : '');
    const mapPoint = r.accident_map_x != null && r.accident_map_y != null ? `<br><span class="muted">выбран на карте</span>` : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${fmt(String(r.performed_at).slice(0,10))}</td>
      <td><b>${fmt(r.loco_number)}</b><br><span class="muted">${fmt(r.model)} / ${fmt(r.section)}</span></td>
      <td><span class="tag ${isAccident ? 'red' : 'green'}">${fmt(r.entry_type)}${r.is_full_service ? ' <span class="tag green">Полное ТО</span>' : ''}</span><br>${fmt(r.status)}</td>
      <td>${fmt(r.employee)}</td>
      <td>${fmt(reasonText)}</td>
      <td>${fmt(r.actions_text)}</td>
      <td>${parts}</td>
      <td>${escapeAttr(fmt(r.block))}${turnoutLink(r)}${mapPoint}<br><span class="muted">${fmt(r.downtime)}</span></td>
      <td class="recordActions"><button type="button" class="secondary detailsBtn">Подробнее</button><button type="button" class="red deleteBtn">Удалить</button></td>
    `;
    tr.querySelector('.detailsBtn').onclick = () => toggleRecordDetails(tr, r);
    tr.querySelector('.deleteBtn').onclick = () => deleteRecord(r.id);
    tbody.appendChild(tr);
  }
}

function filterQuery() {
  const p = new URLSearchParams();
  if ($('fDateFrom').value) p.set('dateFrom', $('fDateFrom').value);
  if ($('fDateTo').value) p.set('dateTo', $('fDateTo').value);
  if ($('fLocomotive').value) p.set('locomotiveId', $('fLocomotive').value);
  if ($('fSection').value) p.set('section', $('fSection').value);
  if ($('fEntryType').value) p.set('entryTypeId', $('fEntryType').value);
  if ($('fAccidentType').value) p.set('accidentTypeId', $('fAccidentType').value);
  if ($('fQ').value.trim()) p.set('q', $('fQ').value.trim());
  return p;
}

async function loadJournal() {
  const p = filterQuery();
  const rows = await api('/api/records?' + p.toString());
  renderRecords(rows);
  $('exportLink').href = '/api/export.csv?' + p.toString();
}

function renderPendingWriteoffTable(scope, rows) {
  const table = $(scope === 'car' ? 'carPendingWriteoffTable' : 'railPendingWriteoffTable');
  if (!table) return;
  if (!rows || !rows.length) {
    table.innerHTML = '<tr><td class="empty">После последнего списания новых использованных запчастей нет</td></tr>';
    return;
  }
  table.innerHTML = `<thead><tr><th>Артикул</th><th>Название</th><th>Количество</th><th>Ед.</th><th>Записей</th><th>Последнее внесение</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${escapeAttr(r.article)}</b></td><td>${escapeAttr(r.name || '')}</td><td><b>${formatQty(r.qty)}</b></td><td>${escapeAttr(r.unit || 'шт')}</td><td>${r.records_count || 0}</td><td>${formatDateTime(r.last_recorded_at)}</td></tr>`).join('')}</tbody>`;
}

async function loadPendingWriteoff(scope) {
  const data = await api('/api/parts-writeoff/pending?scope=' + encodeURIComponent(scope));
  const lastEl = $(scope === 'car' ? 'carLastWriteoff' : 'railLastWriteoff');
  if (lastEl) lastEl.textContent = formatDateTime(data.lastWriteoffAt);
  renderPendingWriteoffTable(scope, data.rows || []);
}

async function performWriteoff(scope) {
  const input = $(scope === 'car' ? 'carWriteoffAt' : 'railWriteoffAt');
  if (!input?.value) return toast('Укажите дату и время списания');
  const date = new Date(input.value);
  if (Number.isNaN(date.getTime())) return toast('Некорректная дата списания');
  if (!confirm('Зафиксировать списание на выбранную дату и время?')) return;
  await api('/api/parts-writeoff', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, writtenOffAt: date.toISOString() })
  });
  toast('Списание зафиксировано');
  input.value = localDateTimeInput();
  await loadPendingWriteoff(scope);
}

function barRows(el, rows, labelFn, valueField) {
  const max = Math.max(...rows.map(r => Number(r[valueField]) || 0), 1);
  if (!rows.length) { el.innerHTML = '<div class="empty">Нет данных</div>'; return; }
  el.innerHTML = rows.map(r => {
    const val = Number(r[valueField]) || 0;
    const w = Math.max(4, Math.round(val / max * 100));
    return `<div class="barRow"><div>${labelFn(r)}</div><div class="bar"><i style="width:${w}%"></i></div><b>${val}</b></div>`;
  }).join('');
}

let railProblemSectionFilter = '';
let lastRailProblemRows = [];

function railProblemSectionButtons() {
  const sections=[...new Set(['','Секция 1','Секция 2','Секция 3',...lastRailProblemRows.map(r=>r.section||'Без секции'),railProblemSectionFilter])];
  return `<div class="sectionSwitcher" id="railProblemSectionSwitcher">${sections.map(section=>
    `<button type="button" class="sectionSwitchBtn ${railProblemSectionFilter===section?'active':''}" data-section="${escapeAttr(section)}">${escapeAttr(section||'Все секции')}</button>`).join('')}</div>`;
}

function normalizedRailLocations(rows) {
  const grouped=new Map();
  for(const row of rows||[]){
    const section=normalizeSection(row.section)||String(row.section||'').trim()||'Без секции';
    const block=LocoRailMap.canonicalBlock(section,row.block)||String(row.block||'').trim()||'Место не указано';
    const key=section+'|'+LocoRailMap.blockKey(block),count=Number(row.records_count)||0;
    const old=grouped.get(key);
    if(old)old.records_count+=count;else grouped.set(key,{...row,section,block,records_count:count});
  }
  return [...grouped.values()];
}

function bindRailProblemSectionButtons() {
  document.querySelectorAll('#railProblemSectionSwitcher .sectionSwitchBtn').forEach(btn => {
    btn.addEventListener('click', () => {
      railProblemSectionFilter = btn.dataset.section || '';
      renderGroupedBlockStats(lastRailProblemRows);
      window.refreshExpandableCards && window.refreshExpandableCards();
    });
  });
}

function renderGroupedBlockStats(rows) {
  const box = $('blockStats');
  if (!box) return;
  rows=normalizedRailLocations(rows);
  lastRailProblemRows = rows;
  if (!rows || !rows.length) {
    box.innerHTML = railProblemSectionButtons() + '<div class="empty">Нет данных</div>';
    bindRailProblemSectionButtons();
    return;
  }
  const filtered = rows.filter(r => !railProblemSectionFilter || r.section===railProblemSectionFilter);
  const grouped = new Map();
  for (const r of filtered) {
    const section = r.section || 'Без секции';
    if (!grouped.has(section)) grouped.set(section, []);
    grouped.get(section).push(r);
  }
  const body = grouped.size ? [...grouped.entries()].map(([section, items]) => {
    const max = Math.max(1, ...items.map(i => Number(i.records_count) || 0));
    return `<div class="sectionBlockGroup"><h3>${escapeAttr(section)}</h3>${items.map(i => {
      const val = Number(i.records_count) || 0;
      return `<div class="barRow"><b>${escapeAttr(i.block || 'Не указано')}</b><div class="bar"><i style="width:${Math.max(5, val / max * 100)}%"></i></div><span>${val}</span></div>`;
    }).join('')}</div>`;
  }).join('') : '<div class="empty">Нет данных по выбранной секции</div>';
  box.innerHTML = railProblemSectionButtons() + body;
  bindRailProblemSectionButtons();
}

function renderRailProblemMaps(rows, points = [], turnoutRows = []) {
  const box = $('railProblemMaps');
  if (!box) return;
  rows = normalizedRailLocations(rows);
  const selected = normalizeSection($('statMapSection')?.value || $('statSection')?.value);
  const sections = selected ? [selected] : RAIL_SECTIONS;
  const layer = $('statMapLayer').value;
  const showBlocks = layer !== 'turnouts';
  const showTurnouts = layer !== 'blocks';
  const turnoutCounts = new Map(showTurnouts ? turnoutRows.map(row => [row.id, Number(row.records_count)]) : []);
  box.replaceChildren();
  for (const section of sections) {
    const blockCounts = new Map(), unknown = [];
    for (const row of rows.filter(item => showBlocks && item.section === section)) {
      const block = LocoRailLayout.blockByName(section,row.block);
      if (block) blockCounts.set(block.id,(blockCounts.get(block.id) || 0) + row.records_count);
      else unknown.push(row);
    }
    const positioned = points.filter(point => showBlocks && normalizeSection(point.section) === section &&
      !LocoRailLayout.blockByName(section,point.block));
    const affected = LocoRailLayout.layouts[section].turnouts
      .filter(item => turnoutCounts.get(item.id) > 0)
      .sort((a,b) => turnoutCounts.get(b.id) - turnoutCounts.get(a.id) || a.name.localeCompare(b.name,'ru',{numeric:true}));
    const card = document.createElement('section');
    card.className = 'railProblemSection';
    const title = document.createElement('h3');
    title.textContent = section;
    const map = document.createElement('div');
    const note = document.createElement('p');
    note.className = 'muted mapNote';
    const counters = [];
    if (showBlocks) counters.push('Блоков с авариями: ' + blockCounts.size);
    if (showTurnouts) counters.push('Аварий на стрелках: ' + affected.reduce((sum,item) => sum + turnoutCounts.get(item.id),0));
    note.textContent = counters.join(' · ');
    card.append(title,map,note);
    if (affected.length) {
      const list = document.createElement('ul');
      list.className = 'railTurnoutAccidents';
      list.setAttribute('aria-label','Аварии на стрелках за выбранный период');
      for (const turnout of affected) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = '/rail-turnouts.html?turnout=' + encodeURIComponent(turnout.id);
        link.textContent = turnout.name + ' · ' + turnoutCounts.get(turnout.id);
        item.append(link);
        list.append(item);
      }
      card.append(list);
    }
    if (unknown.length) {
      const unmatched = document.createElement('p');
      unmatched.className = 'muted';
      unmatched.textContent = 'Исторические места без совпадения по названию: ' +
        unknown.map(row => row.block+' ('+row.records_count+')').join(', ');
      card.append(unmatched);
    }
    LocoRailDiagram.render(map,section,{
      blockCounts, turnoutCounts, onlyProblems:true, largeCounts:true, points:positioned,
      onTurnout: turnout => { location.href = '/rail-turnouts.html?turnout=' + encodeURIComponent(turnout.id); },
    });
    box.append(card);
  }
  const unassigned = rows.filter(row => showBlocks && !RAIL_SECTIONS.includes(row.section));
  if (unassigned.length) {
    const info = document.createElement('div');
    info.className = 'info';
    info.textContent = 'Аварии без определённой секции. ' +
      unassigned.map(row => row.section+' · '+row.block+' — '+row.records_count).join(', ');
    box.append(info);
  }
}

function formatQty(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
}

function renderPartsUsageTable(rows) {
  const table = $('partsUsageTable');
  if (!table) return;
  if (!rows || !rows.length) {
    table.innerHTML = '<tr><td class="empty">За выбранный период запчасти не использовались</td></tr>';
    return;
  }
  table.innerHTML = `
    <thead><tr>
      <th>Артикул</th><th>Название</th><th>Израсходовано</th><th>Ед.</th><th>Записей</th><th>Поездов</th><th>Последнее использование</th><th>Остаток</th><th>Мин.</th><th>Где использовалась</th>
    </tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  for (const r of rows) {
    const balance = r.balance == null ? '—' : formatQty(r.balance);
    const minBalance = r.min_balance == null ? '—' : formatQty(r.min_balance);
    const low = r.balance != null && r.min_balance != null && Number(r.balance) <= Number(r.min_balance);
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><b>${fmt(r.article)}</b></td>
      <td>${fmt(r.name || 'без названия')}</td>
      <td><b>${formatQty(r.used_qty)}</b></td>
      <td>${fmt(r.unit || 'шт')}</td>
      <td>${fmt(r.records_count)}</td>
      <td>${fmt(r.locos_count)}</td>
      <td>${r.last_used_at ? fmt(String(r.last_used_at).slice(0,10)) : '—'}</td>
      <td>${low ? '<span class="tag red">' + balance + '</span>' : balance}</td>
      <td>${minBalance}</td>
      <td>${fmt(r.locomotives || '—')}</td>
    `;
    tbody.appendChild(tr);
  }
}

function applyStatsPeriod() {
  const period = $('statPeriod').value;
  const today = todayISO();
  if (period === '7') {
    $('statDateFrom').value = addDays(today, -6);
    $('statDateTo').value = today;
  } else if (period === '30') {
    $('statDateFrom').value = addDays(today, -29);
    $('statDateTo').value = today;
  } else if (period === 'month') {
    $('statDateFrom').value = today.slice(0,7)+'-01';
    $('statDateTo').value = today;
  } else if (period === 'all') {
    $('statDateFrom').value = '';
    $('statDateTo').value = '';
  }
}

function statsQuery() {
  const p = new URLSearchParams();
  if ($('statDateFrom').value) p.set('dateFrom', $('statDateFrom').value);
  if ($('statDateTo').value) p.set('dateTo', $('statDateTo').value);
  if ($('statSection').value) p.set('section', $('statSection').value);
  if ($('statEntryType').value) p.set('entryTypeId', $('statEntryType').value);
  if ($('statAccidentType')?.value) p.set('accidentTypeId', $('statAccidentType').value);
  if ($('statMapSection')?.value) p.set('mapSection', $('statMapSection').value);
  if ($('statMapAccidentType')?.value) p.set('mapAccidentTypeId', $('statMapAccidentType').value);
  return p;
}

async function loadStats() {
  const q = statsQuery();
  const s = await api('/api/stats?' + q.toString());
  $('kTotal').textContent = s.totals.total_records;
  $('kService').textContent = s.totals.services;
  $('kAccidents').textContent = s.totals.accidents;
  const fleet = s.fleetCurrent || {};
  if ($('kFleetOnLayout')) $('kFleetOnLayout').textContent = fleet.on_layout ?? 0;
  if ($('kFleetReserve')) $('kFleetReserve').textContent = fleet.reserve ?? 0;
  if ($('kFleetMaintenance')) $('kFleetMaintenance').textContent = fleet.maintenance ?? 0;
  barRows($('problemLocos'), s.problemLocos, r => `<b>${r.number}</b> ${r.model || ''}<br><span class="muted">${r.section || ''}</span>`, 'records_count');
  barRows($('reasonsStats'), s.reasons, r => r.name, 'records_count');
  barRows($('partsStats'), s.partUsage, r => `<b>${r.article}</b><br><span class="muted">${r.name || 'без названия'}</span>`, 'used_qty');
  barRows($('employeeStats'), s.employees, r => r.full_name, 'records_count');
  $('overdueStats').innerHTML = s.overdue.map(r => `<p><b>${r.number}</b> ${r.model || ''} — последнее ТО: ${r.last_service ? String(r.last_service).slice(0,10) : 'нет записей'} ${r.days_after_service ? '(' + r.days_after_service + ' дн.)' : ''}</p>`).join('') || '<div class="empty">Нет данных</div>';
  renderGroupedBlockStats(s.blocksBySection || s.blocks || []);
  renderRailProblemMaps(s.mapBlocksBySection || s.blocksBySection || [],s.mapPoints || [],s.mapTurnouts || []);
  barRows($('statusStats'), s.statuses, r => r.name, 'records_count');

  const partSummary = s.partUsageSummary || {};
  if ($('kPartPositions')) $('kPartPositions').textContent = partSummary.part_positions || 0;
  if ($('kPartTotalQty')) $('kPartTotalQty').textContent = formatQty(partSummary.total_used_qty || 0);
  if ($('kPartRecords')) $('kPartRecords').textContent = partSummary.records_with_parts || 0;
  if ($('kPartLowStock')) $('kPartLowStock').textContent = partSummary.low_stock_count || 0;
  renderPartsUsageTable(s.partUsageDetailed || []);
  if ($('partsExcelLink')) $('partsExcelLink').href = '/api/parts-usage.xls?' + q.toString();
  await loadPendingWriteoff('rail');
}


function renderTrainHistory(rows) {
  const table = $('trainHistoryTable');
  if (!rows || !rows.length) {
    table.innerHTML = '<tr><td class="empty">По этому поезду пока нет записей</td></tr>';
    return;
  }
  table.innerHTML = `
    <thead><tr><th>Дата</th><th>Тип / статус</th><th>Сотрудник</th><th>Причина</th><th>Что сделано</th><th>Запчасти</th><th>Место</th></tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  for (const r of rows) {
    const parts = (r.parts || []).map(p => `<span class="tag">${p.article}: ${p.qty} ${p.unit || 'шт'}</span>`).join('') || '<span class="muted">—</span>';
    const reasonText = [r.accident_type, r.reason].filter(Boolean).join(r.accident_type && r.reason ? ': ' : '');
    const mapPoint = r.accident_map_x != null && r.accident_map_y != null ? `<br><span class="muted">выбран на карте</span>` : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${fmt(String(r.performed_at).slice(0,10))}</td>
      <td>${fmt(r.entry_type)}${r.is_full_service ? ' <span class="tag green">Полное ТО</span>' : ''}<br><span class="muted">${fmt(r.status)}</span></td>
      <td>${fmt(r.employee)}</td>
      <td>${fmt(reasonText)}</td>
      <td>${fmt(r.actions_text)}</td>
      <td>${parts}</td>
      <td>${escapeAttr(fmt(r.block))}${turnoutLink(r)}${mapPoint}<br><span class="muted">${fmt(r.downtime)}</span></td>
    `;
    tbody.appendChild(tr);
  }
}

function renderTrainComments(rows) {
  $('trainComments').innerHTML = (rows || []).map(c => `
    <div class="commentItem commentItemWithAction">
      <div class="commentTop"><span class="muted">${fmt(String(c.created_at).slice(0,10))}</span><button type="button" class="red smallCommentDelete" data-id="${c.id}">Удалить</button></div>
      <p>${escapeAttr(c.comment)}</p>
    </div>
  `).join('') || '<div class="empty">Комментариев пока нет</div>';
  $('trainComments').querySelectorAll('.smallCommentDelete').forEach(btn => {
    btn.onclick = () => deleteTrainComment(Number(btn.dataset.id));
  });
}

async function deleteTrainComment(commentId) {
  const locoId = Number(SELECTED_TRAIN_ID);
  if (!locoId || !commentId) return;
  if (!confirm('Удалить комментарий по поезду?')) return;
  await api(`/api/locomotives/${locoId}/comments/${commentId}`, { method: 'DELETE' });
  toast('Комментарий удалён');
  await loadTrainDetails(locoId);
}

async function loadTrainDetails(id = null) {
  if (id) SELECTED_TRAIN_ID = Number(id);
  if (!SELECTED_TRAIN_ID) {
    const first = activeRows(DATA.locomotives)[0];
    if (first) SELECTED_TRAIN_ID = Number(first.id);
  }
  const selectedId = Number(SELECTED_TRAIN_ID);
  if (!selectedId) {
    $('trainInfo').innerHTML = 'Поезд не выбран';
    $('trainTotal').textContent = '—';
    $('trainServices').textContent = '—';
    $('trainAccidents').textContent = '—';
    $('trainLastService').textContent = '—';
    $('trainLastFullService').textContent = '—';
    $('trainParts').innerHTML = '<div class="empty">Выберите поезд</div>';
    $('trainComments').innerHTML = '<div class="empty">Выберите поезд</div>';
    $('trainHistoryTable').innerHTML = '<tr><td class="empty">Выберите поезд</td></tr>';
    renderTrainList();
    return;
  }
  const data = await api(`/api/locomotives/${selectedId}/summary`);
  const l = data.locomotive;
  SELECTED_TRAIN_ID = Number(l.id);
  const existing = DATA.locomotives.find(x => Number(x.id) === Number(l.id));
  if (existing) existing.current_status = l.current_status;
  $('trainInfo').innerHTML = `<b>${fmt(l.number)}</b><br>Модель: ${fmt(l.model)}<br>Секция: ${fmt(l.section)}<br>Текущий статус: ${fmt(l.current_status)}<br>Комментарий из карточки: ${fmt(l.comment)}`;
  $('trainTotal').textContent = data.summary.total_records || 0;
  $('trainServices').textContent = data.summary.services || 0;
  $('trainAccidents').textContent = data.summary.accidents || 0;
  $('trainLastService').textContent = data.summary.last_service ? String(data.summary.last_service).slice(0,10) : '—';
  $('trainLastFullService').textContent = data.summary.last_full_service ? String(data.summary.last_full_service).slice(0,10) : '—';
  barRows($('trainParts'), data.partUsage || [], r => `<b>${r.article}</b><br><span class="muted">${r.name || 'без названия'}</span>`, 'used_qty');
  renderTrainComments(data.comments || []);
  renderTrainHistory(data.history || []);
  renderTrainList();
}

async function saveTrainComment() {
  const id = Number(SELECTED_TRAIN_ID);
  const comment = $('trainCommentText').value.trim();
  if (!id) return toast('Выберите поезд');
  if (!comment) return toast('Комментарий пустой');
  await api(`/api/locomotives/${id}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ comment }),
  });
  $('trainCommentText').value = '';
  toast('Комментарий сохранён');
  await loadTrainDetails();
}

async function boot() {
  try {
    await api('/api/health');
    $('dbStatus').textContent = 'База подключена';
    $('dbStatus').className = 'brandChip ok';
    DATA = await api('/api/bootstrap');
    $('totalRecords').textContent = `Записей: ${DATA.totals.records}`;
    initControls();
    setDefaults();
    await loadJournal();
    await loadStats();
  } catch (err) {
    $('dbStatus').textContent = 'База недоступна';
    $('dbStatus').className = 'brandChip bad';
    toast(err.message);
  }
}

for (const b of document.querySelectorAll('.tabs button')) {
  b.onclick = async () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    $(b.dataset.tab).classList.add('active');
    if (b.dataset.tab === 'journal') await loadJournal();
    if (b.dataset.tab === 'stats') await loadStats();
    if (b.dataset.tab === 'trains') await loadTrainDetails();
  };
}

$('serviceForm').onsubmit = e => submitService(e).catch(err=>toast(err.message));
$('accidentForm').onsubmit = e => submitAccident(e).catch(err=>toast(err.message));
$('serviceAddPartBtn').onclick = () => addPartLine('servicePartsBox');
$('serviceLocomotiveText').oninput = () => refreshLocoInfo('service');
$('serviceLocomotiveText').onchange = () => commitLocoNumber('service');
$('serviceLocomotiveText').onblur = () => commitLocoNumber('service');
$('accidentLocomotiveText').oninput = () => refreshLocoInfo('accident');
$('accidentLocomotiveText').onchange = () => commitLocoNumber('accident');
$('accidentLocomotiveText').onblur = () => commitLocoNumber('accident');
$('accidentMapSection').onchange = () => {
  accidentSectionPinned = Boolean($('accidentMapSection').value);
  clearAccidentLocation();
  refreshAccidentMap();
};
$('accidentBlock').onchange = () => {
  selectAccidentBlock(LocoRailLayout.block($('accidentBlock').value));
  accidentDiagram?.focus(SELECTED_ACCIDENT_BLOCK?.id);
};
$('accidentTurnout').onchange = () => {
  selectAccidentTurnout(LocoRailLayout.turnout($('accidentTurnout').value));
  accidentDiagram?.focus(SELECTED_ACCIDENT_TURNOUT?.id);
};
$('clearAccidentLocation').onclick = clearAccidentLocation;
$('accidentForm').addEventListener('reset', () => {
  accidentSectionPinned = false;
  setTimeout(() => { clearAccidentLocation(); refreshLocoInfo('accident'); }, 0);
});
$('trainSearch').oninput = renderTrainList;
if ($('trainSectionFilter')) $('trainSectionFilter').onchange = renderTrainList;
$('saveTrainComment').onclick = saveTrainComment;
$('applyFilters').onclick = loadJournal;
if ($('fSection')) $('fSection').onchange = loadJournal;
if ($('fAccidentType')) $('fAccidentType').onchange = loadJournal;
$('applyStats').onclick = loadStats;
if ($('statMapSection')) $('statMapSection').onchange = loadStats;
if ($('statMapAccidentType')) $('statMapAccidentType').onchange = loadStats;
$('statMapLayer').onchange = loadStats;
if ($('railWriteoffBtn')) $('railWriteoffBtn').onclick = () => performWriteoff('rail');
$('statPeriod').onchange = () => { applyStatsPeriod(); loadStats(); };
$('statDateFrom').onchange = () => { $('statPeriod').value = 'manual'; };
$('statDateTo').onchange = () => { $('statPeriod').value = 'manual'; };

boot();
