const $ = (id) => document.getElementById(id);
let ENTITY = 'employees';

const cfg = {
  audio_guide_problems:simple('Аудиогиды: типовые проблемы'),
  rail_turnout_work_types:simple('Виды работ по стрелкам'),
  audio_guides:{title:'Аудиогиды',help:'Добавьте устройство с новой маркировкой от 001 до 999. Номер после сохранения закреплён за устройством. Удаление убирает аудиогид из рабочего списка и сохраняет его историю. Для восстановления включите «Активен» и сохраните изменения.',fields:[
    {name:'number',label:'Маркировка 001–999',type:'text',required:true,readonly:true},
    {name:'current_status',label:'Текущий статус',type:'select',options:[['','Не указан'],['В ремонте','В ремонте'],['У кассиров','У кассиров']]},
    {name:'comment',label:'Комментарий',type:'text'},
    {name:'active',label:'Активен',type:'checkbox'}]},
  planning_templates:{title:'Шаблоны задач месяца',help:'Активный шаблон создаёт одну плановую задачу на активного сотрудника в начале каждого месяца. Первый месяц задаётся явно. Если указан текущий месяц, задача появится в течение минуты. Изменения действуют для будущих задач. Удалённая вручную задача в том же месяце повторно не создаётся.',fields:[
    {name:'title',label:'Задача',type:'text',required:true},
    {name:'employee_id',label:'Сотрудник',type:'select',options:[]},
    {name:'planned_hours',label:'План часов',type:'number',default:11,required:true},
    {name:'start_month',label:'Начиная с месяца',type:'month',required:true},
    {name:'comment',label:'Комментарий',type:'text'},
    {name:'ue_complexity',label:'1. Сложность',type:'select',options:[['simple','Мелкое изменение'],['system','Понимание системы'],['logic','Новая логика / проектирование'],['rnd','Исследование R&D']]},
    {name:'ue_uncertainty',label:'2. Неопределённость',type:'select',options:[['clear','Чёткое ТЗ'],['details','Уточнение деталей'],['floating','Плавающее ТЗ'],['unknown','Способ неизвестен']]},
    {name:'ue_impact',label:'3. Влияние ошибки',type:'select',options:[['local','Локальный дефект'],['part','Часть системы'],['system','Вся система'],['critical','Критический риск']]},
    {name:'ue_multi',label:'4. Области знаний',type:'select',options:[['1','1 область'],['2','2 области'],['3plus','3+ области']]},
    {name:'ue_urgency',label:'5. Срочность',type:'select',options:[['planned','Плановая'],['urgent','Срочно'],['critical','Критическая']]},
    {name:'active',label:'Активен',type:'checkbox'}]},
  employees: {
    title: 'Сотрудники',
    fields: [
      { name: 'full_name', label: 'ФИО / имя', type: 'text', required: true },
      { name: 'role', label: 'Роль', type: 'select', options: [['worker','Работник'],['manager','Руководитель'],['admin','Админ']] },
      { name: 'active', label: 'Активен', type: 'checkbox' },
    ],
  },
  locomotives: {
    title: 'Локомотивы / поезда',
    fields: [
      { name: 'number', label: 'Номер / адрес', type: 'text', required: true },
      { name: 'model', label: 'Модель', type: 'text' },
      { name: 'section', label: 'Секция', type: 'select', options: [['Секция 1','Секция 1'],['Секция 2','Секция 2'],['Секция 3','Секция 3'],['Без секции','Без секции']] },
      { name: 'comment', label: 'Комментарий', type: 'text' },
      { name: 'active', label: 'Активен', type: 'checkbox' },
    ],
  },
  cars: {
    title: 'Автомобили',
    fields: [
      { name: 'number', label: 'Номер / адрес', type: 'text', required: true },
      { name: 'section', label: 'Основной маршрут (необязательно)', type: 'text' },
      { name: 'comment', label: 'Комментарий', type: 'text' },
      { name: 'current_status', label: 'Текущий статус', type: 'select', options: [['На макете','На макете'],['На ремонте','На ремонте'],['В запасе','В запасе'],['Снят с линии','Снят с линии'],['Поставлен обратно','Поставлен обратно'],['Вышел из строя','Вышел из строя'],['Передан в ремонт','Передан в ремонт'],['Ожидает запчасти','Ожидает запчасти'],['Требует проверки','Требует проверки']] },
      { name: 'photo_path', label: 'Фото', type: 'image' },
      { name: 'active', label: 'Активен', type: 'checkbox' },
    ],
  },
  parts: {
    title: 'ЖД артикулы / запчасти',
    fields: [
      { name: 'article', label: 'Артикул', type: 'text', required: true },
      { name: 'name', label: 'Название', type: 'text' },
      { name: 'unit', label: 'Ед.', type: 'text', default: 'шт' },
      { name: 'balance', label: 'Остаток', type: 'number' },
      { name: 'min_balance', label: 'Мин. остаток', type: 'number', default: 0 },
      { name: 'active', label: 'Активен', type: 'checkbox' },
    ],
  },
  car_parts: {
    title: 'Авто артикулы / запчасти',
    fields: [
      { name: 'article', label: 'Артикул', type: 'text', required: true },
      { name: 'name', label: 'Название', type: 'text' },
      { name: 'unit', label: 'Ед.', type: 'text', default: 'шт' },
      { name: 'balance', label: 'Остаток', type: 'number' },
      { name: 'min_balance', label: 'Мин. остаток', type: 'number', default: 0 },
      { name: 'active', label: 'Активен', type: 'checkbox' },
    ],
  },
  actions: simple('ЖД типовые работы'),
  accident_types: simple('ЖД типовые аварии'),
  reason_categories: simple('ЖД категории причин'),
  entry_types: simple('ЖД типы записей'),
  statuses: simple('ЖД статусы'),
  car_actions: simple('Авто типовые работы'),
  car_accident_types: simple('Авто типовые аварии'),
  car_reason_categories: simple('Авто категории причин'),
  car_entry_types: simple('Авто типы записей'),
  car_statuses: simple('Авто статусы'),
};

function simple(title) {
  return { title, fields: [
    { name: 'name', label: 'Название', type: 'text', required: true },
    { name: 'active', label: 'Активен', type: 'checkbox' },
  ]};
}

function token() { return localStorage.getItem('locoAdminToken') || ''; }
function headers() { return { 'Content-Type': 'application/json', 'x-admin-token': token() }; }
function toast(text) { const el = $('toast'); el.textContent = text; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2500); }

async function api(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { ...(options.headers || {}), 'x-admin-token': token() } });
  const type = res.headers.get('content-type') || '';
  const body = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(body.error || body || 'Ошибка запроса');
  return body;
}

function fieldInput(f, value, prefix = '') {
  if(value===undefined && f.type!=='checkbox') value=f.default ?? '';
  const id = `${prefix}${f.name}`;
  if (f.type === 'image') {
    const src = String(value || '');
    return `<label class="adminImageField">${f.label}
      <img class="adminImagePreview" src="${escapeHtml(src)}" alt="Фото" ${src ? '' : 'hidden'}>
      <input id="${id}" data-field="${f.name}" type="hidden" value="${escapeHtml(src)}">
      <input class="adminImagePicker" type="file" accept="image/*">
      <button class="secondary clearAdminImage" type="button">Убрать фото</button>
    </label>`;
  }
  if (f.type === 'checkbox') {
    const checked = value === true || value === undefined ? 'checked' : '';
    return `<label>${f.label}<input id="${id}" data-field="${f.name}" type="checkbox" ${checked}></label>`;
  }
  if (f.type === 'select') {
    const opts = (f.options || []).map(([v,t]) => `<option value="${escapeHtml(v)}" ${String(value || f.default || '') === String(v) ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('');
    return `<label>${f.label}<select id="${id}" data-field="${f.name}">${opts}</select></label>`;
  }
  return `<label>${f.label}<input id="${id}" data-field="${f.name}" type="${f.type}" value="${escapeHtml(value ?? f.default ?? '')}" ${f.required ? 'required' : ''}></label>`;
}

function readForm(form) {
  const obj = {};
  for (const el of form.querySelectorAll('[data-field]')) {
    const f = el.dataset.field;
    if (el.type === 'checkbox') obj[f] = el.checked;
    else if (el.type === 'number') obj[f] = el.value === '' ? null : Number(el.value);
    else obj[f] = el.value.trim();
  }
  return obj;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
}

async function imageFileToDataUrl(file) {
  if (!file) return '';
  if (!String(file.type || '').startsWith('image/')) throw new Error('Выберите файл изображения');
  const raw = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Не удалось открыть изображение'));
    el.src = raw;
  });
  const maxSide = 900;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.78);
}

function bindImageInputs(scope) {
  scope.querySelectorAll('.adminImagePicker').forEach(input => {
    input.onchange = async () => {
      const wrap = input.closest('.adminImageField');
      const hidden = wrap.querySelector('[data-field="photo_path"]');
      const preview = wrap.querySelector('.adminImagePreview');
      try {
        const dataUrl = await imageFileToDataUrl(input.files?.[0]);
        if (!dataUrl) return;
        hidden.value = dataUrl;
        preview.src = dataUrl;
        preview.hidden = false;
        hidden.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (err) { toast(err.message || 'Ошибка фотографии'); }
      finally { input.value = ''; }
    };
  });
  scope.querySelectorAll('.clearAdminImage').forEach(btn => {
    btn.onclick = () => {
      const wrap = btn.closest('.adminImageField');
      const hidden = wrap.querySelector('[data-field="photo_path"]');
      const preview = wrap.querySelector('.adminImagePreview');
      hidden.value = '';
      preview.removeAttribute('src');
      preview.hidden = true;
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    };
  });
}

function renderCreateForm() {
  const c = cfg[ENTITY];
  $('entityTitle').textContent = c.title;
  $('entityHelp').textContent=c.help || ''; $('entityHelp').hidden=!c.help;
  $('createTitle').hidden=false;
  $('createForm').hidden=false;
  $('createForm').innerHTML = c.fields.map(f => fieldInput(f, undefined, 'new_')).join('') + '<div class="adminCreateAction"><button class="primary" type="submit">Добавить</button></div>';
  bindImageInputs($('createForm'));
}

function renderTable(rows) {
  const c = cfg[ENTITY];
  const table = $('adminTable');
  table.innerHTML = `<thead><tr>${c.fields.map(f => `<th>${f.label}</th>`).join('')}<th>Действия</th></tr></thead><tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.dataset.id = row.id;
    tr.innerHTML = c.fields.map(f => `<td>${cellInput(f, row[f.name])}</td>`).join('') + `
      <td>
        <button class="red deleteRow" type="button" ${ENTITY==='audio_guides' && !row.active?'disabled':''}>${ENTITY==='audio_guides'?'Удалить':'Выключить'}</button>
      </td>`;
    tr.dataset.dirty = '0';
    tr.querySelectorAll('[data-field]').forEach(el => {
      const markDirty = () => { tr.dataset.dirty = '1'; tr.classList.add('dirtyRow'); };
      el.addEventListener('input', markDirty);
      el.addEventListener('change', markDirty);
    });
    tr.querySelector('.deleteRow').onclick = () => deactivateRow(row.id);
    tbody.appendChild(tr);
    bindImageInputs(tr);
  }
}

function cellInput(f, value) {
  if(f.readonly) return `<input data-field="${f.name}" value="${escapeHtml(value ?? '')}" readonly>`;
  if (f.type === 'image') {
    const src = String(value || '');
    return `<div class="adminImageField adminImageCell">
      <img class="adminImagePreview" src="${escapeHtml(src)}" alt="Фото" ${src ? '' : 'hidden'}>
      <input data-field="${f.name}" type="hidden" value="${escapeHtml(src)}">
      <input class="adminImagePicker" type="file" accept="image/*">
      <button class="secondary clearAdminImage" type="button">Убрать</button>
    </div>`;
  }
  if (f.type === 'checkbox') return `<input data-field="${f.name}" type="checkbox" ${value ? 'checked' : ''}>`;
  if (f.type === 'select') return `<select data-field="${f.name}">${(f.options || []).map(([v,t]) => `<option value="${escapeHtml(v)}" ${String(value || '') === String(v) ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select>`;
  return `<input data-field="${f.name}" type="${f.type}" value="${escapeHtml(value ?? '')}">`;
}

async function loadEntity() {
  if(ENTITY==='planning_templates') {
    const employees=await api('/api/admin/employees');
    cfg.planning_templates.fields.find(f=>f.name==='employee_id').options=[['','Выберите сотрудника'],...employees.map(e=>[e.id,e.full_name+(e.active?'':' (отключён)')])];
    const d=new Date(LocoUE.today().slice(0,7)+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);
    cfg.planning_templates.fields.find(f=>f.name==='start_month').default=d.toISOString().slice(0,7);
  }
  renderCreateForm();
  const rows = await api(`/api/admin/${ENTITY}`);
  renderTable(rows);
}

async function createItem(e) {
  e.preventDefault();
  try {
    const body = readForm($('createForm'));
    await fetch(`/api/admin/${ENTITY}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) }).then(async res => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Ошибка сохранения');
    });
    $('createForm').reset();
    toast('Добавлено и сохранено');
    await loadEntity();
  } catch (err) {
    toast(err.message || 'Ошибка добавления');
  }
}

async function saveRowRequest(tr) {
  const body = readForm(tr);
  await fetch(`/api/admin/${ENTITY}/${tr.dataset.id}`, { method: 'PUT', headers: headers(), body: JSON.stringify(body) }).then(async res => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Ошибка сохранения');
  });
}

async function saveRow(tr) {
  try {
    await saveRowRequest(tr);
    toast('Сохранено');
    await loadEntity();
  } catch (err) {
    toast(err.message || 'Ошибка сохранения');
  }
}

async function saveAllRows() {
  const rows = [...document.querySelectorAll('#adminTable tbody tr')].filter(tr => tr.dataset.dirty === '1');
  if (!rows.length) return;
  let saved = 0;
  try {
    for (const tr of rows) {
      await saveRowRequest(tr);
      tr.dataset.dirty = '0';
      tr.classList.remove('dirtyRow');
      saved += 1;
    }
    toast(`Сохранено изменённых строк: ${saved}`);
    await loadEntity();
  } catch (err) {
    toast(`Сохранено ${saved} строк. Ошибка: ${err.message || 'не удалось сохранить строку'}`);
  }
}

async function deactivateRow(id) {
  if(ENTITY==='audio_guides' && !confirm('Удалить аудиогид '+id+' из рабочего списка? История поломок и смены статуса сохранится.')) return;
  try {
    await fetch(`/api/admin/${ENTITY}/${id}`, { method: 'DELETE', headers: headers() }).then(async res => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Ошибка выключения');
    });
    await loadEntity();
  } catch (err) {
    toast(err.message || 'Ошибка выключения');
  }
}

$('saveToken').onclick = async () => {
  localStorage.setItem('locoAdminToken', $('adminToken').value.trim());
  try {
    await loadEntity();
    $('authStatus').textContent = 'Доступ открыт';
    toast('Техническая страница открыта');
  } catch (err) {
    $('authStatus').textContent = err.message;
    toast(err.message);
  }
};

$('createForm').onsubmit = createItem;
$('saveAllRows').onclick = saveAllRows;
for (const b of document.querySelectorAll('.side button')) {
  b.onclick = async () => {
    document.querySelectorAll('.side button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    ENTITY = b.dataset.entity;
    try { await loadEntity(); } catch (err) { toast(err.message); }
  };
}

$('adminToken').value = token();
if (token()) {
  loadEntity().then(() => $('authStatus').textContent = 'Доступ открыт').catch(err => $('authStatus').textContent = err.message);
}
