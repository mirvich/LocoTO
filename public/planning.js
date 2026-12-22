let DATA = { employees: [], months: [] };
let CURRENT_OVERVIEW = null;

const $ = (id) => document.getElementById(id);
const fmt = (v) => v == null || v === '' ? '—' : v;
const money = (v) => Number(v || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const escapeHtml = (s) => String(s ?? '').replace(/[&<>\"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
const escapeAttr = escapeHtml;

function cleanPlanningComment(s) {
  const text = String(s || '');
  return /excel|эксель|импортировано|экспортировано/i.test(text) ? '' : text;
}
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}
async function api(url, options = {}) {
  const res = await fetch(url, options);
  const type = res.headers.get('content-type') || '';
  const body = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(body.error || body || 'Ошибка запроса');
  return body;
}
function todayISO() { return LocoUE.today(); }
function currentMonth() { return todayISO().slice(0, 7); }
function firstDayOfMonth(ym = currentMonth()) { return ym + '-01'; }
function lastDayOfMonth(ym = currentMonth()) { return LocoUE.monthEnd(ym); }
function percent(fact, planned) {
  const p = Number(planned || 0), f = Number(fact || 0);
  if (!p) return f > 0 ? 'Без плана' : '—';
  return Math.round(f / p * 100) + '%';
}
function percentShare(value, total) {
  const t = Number(total || 0);
  if (!t) return '0%';
  return Math.round(Number(value || 0) / t * 100) + '%';
}
function progressWidth(fact, planned) {
  const p = Number(planned || 0), f = Number(fact || 0);
  if (!p) return f > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, f / p * 100));
}
function taskStatus(fact, planned, unplanned) {
  if (unplanned) return '<span class="tag">Вне плана</span>';
  const p = Number(planned || 0), f = Number(fact || 0);
  if (!p) return '<span class="tag">Без плана</span>';
  if (f >= p) return '<span class="tag green">Выполнено</span>';
  if (f > 0) return '<span class="tag">В работе</span>';
  return '<span class="tag red">Не начато</span>';
}
function monthName(ym) {
  const [y,m] = String(ym || '').split('-');
  const names = ['','Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  return `${names[Number(m)] || ym} ${y || ''}`.trim();
}
function roleLabel(role) {
  return role === 'admin' ? 'Админ' : role === 'manager' ? 'Руководитель' : 'Работник';
}
function activeEmployees() { return (DATA.employees || []).filter(e => e.active !== false); }

function currentUERating() {
  return {
    complexity: $('ueComplexity')?.value || 'simple',
    uncertainty: $('ueUncertainty')?.value || 'clear',
    impact: $('ueImpact')?.value || 'local',
    multi: $('ueMulti')?.value || '1',
    urgency: $('ueUrgency')?.value || 'planned',
  };
}
function calcUE(hours = Number($('taskPlannedHours')?.value || 0), rating = currentUERating()) {
  const result=LocoUE.calculate(hours,rating);
  return {...result,ue:result.value};
}
function updateUECalculator() {
  const result = calcUE();
  if ($('ueCoefficient')) $('ueCoefficient').textContent = result.coefficient.toLocaleString('ru-RU', { minimumFractionDigits:2, maximumFractionDigits:2 });
  if ($('ueValue')) $('ueValue').textContent = result.ue.toLocaleString('ru-RU', { minimumFractionDigits:2, maximumFractionDigits:2 });
  $('ueUnplannedValue').textContent = calcUE(Number($('quickTaskHours').value || 0)).ue.toLocaleString('ru-RU', { minimumFractionDigits:2, maximumFractionDigits:2 });
}
function productivityText(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.round(n) + '%' : '—';
}

function fillEmployeeSelects() {
  const currentFilter = $('employeeFilter')?.value || '';
  const currentTask = $('taskEmployee')?.value || '';
  const currentHistory = $('historyEmployee')?.value || '';
  const options = activeEmployees().map(e => `<option value="${e.id}">${escapeHtml(e.full_name)}</option>`).join('');

  $('employeeFilter').innerHTML = '<option value="">Все сотрудники</option>' + options;
  $('taskEmployee').innerHTML = options || '<option value="">Сначала добавьте сотрудника на технической странице</option>';
  $('historyEmployee').innerHTML = options || '<option value="">Сначала добавьте сотрудника на технической странице</option>';

  if (currentFilter && activeEmployees().some(e => String(e.id) === String(currentFilter))) $('employeeFilter').value = currentFilter;
  if (currentTask && activeEmployees().some(e => String(e.id) === String(currentTask))) $('taskEmployee').value = currentTask;
  if (currentHistory && activeEmployees().some(e => String(e.id) === String(currentHistory))) $('historyEmployee').value = currentHistory;
  if ($('employeeFilter').value) $('taskEmployee').value = $('employeeFilter').value;
}
async function loadBootstrap() {
  DATA = await api('/api/planning/bootstrap');
  $('dbStatus').textContent = 'База подключена';
  $('dbStatus').className = 'brandChip ok';
  fillEmployeeSelects();
}
function filters() {
  const p = new URLSearchParams();
  p.set('month', $('planMonth').value || currentMonth());
  p.set('workDate', $('workDate').value || todayISO());
  if ($('employeeFilter').value) p.set('employeeId', $('employeeFilter').value);
  return p;
}
async function loadOverview() {
  const data = await api('/api/planning/overview?' + filters().toString());
  CURRENT_OVERVIEW = data;
  $('planningTotal').textContent = `Задач: ${data.summary.tasks_count || 0}`;
  $('kPlanHours').textContent = money(data.summary.planned_hours || 0);
  $('kFactHours').textContent = money(data.summary.fact_hours || 0);
  $('kDonePercent').textContent = percent(data.summary.fact_hours, data.summary.planned_hours);
  $('kTasksCount').textContent = data.summary.tasks_count || 0;
  renderPlanCards(data.employees || []);
}
function renderPlanCards(employees) {
  const box = $('employeePlans');
  if (!employees.length) {
    box.innerHTML = '<div class="card"><div class="empty">Нет сотрудников или задач для выбранного фильтра</div></div>';
    return;
  }
  box.innerHTML = employees.map(e => {
    const planned = Number(e.summary?.planned_hours || 0);
    const fact = Number(e.summary?.fact_hours || 0);
    const tasks = e.tasks || [];
    const dayFact = tasks.reduce((sum, t) => sum + Number(t.day_hours || 0), 0);
    const dayPlan = 11;
    const dayPercent = Math.round(Math.min(100, Math.max(0, dayFact / dayPlan * 100)));
    return `<div class="card employeePlanCard">
      <div class="sectionHead">
        <div>
          <h2>👤 ${escapeHtml(e.full_name)}</h2>
          <p class="muted">${escapeHtml(roleLabel(e.role))} · за выбранный день: ${money(dayFact)} из ${dayPlan} ч</p>
        </div>
        <div class="employeeSummaryPills">
          <span class="brandChip">План месяца: <b>${money(planned)}</b> ч</span>
          <span class="brandChip">Факт месяца: <b>${money(fact)}</b> ч</span>
          <span class="brandChip">День: <b>${dayPercent}%</b></span>
        </div>
      </div>
      <div class="progressBig dayProgress" title="Заполнение рабочего дня: ${money(dayFact)} из ${dayPlan} часов"><i style="width:${dayPercent}%"></i></div>
      ${tasks.length ? taskTable(tasks) : '<div class="empty">У сотрудника пока нет задач на выбранный месяц</div>'}
    </div>`;
  }).join('');
  bindTaskAutosave();
}
function taskTable(tasks) {
  return `<div class="tableWrap planningTableWrap"><table class="planningTaskTable">
    <thead><tr>
      <th>Задача</th><th>План, ч</th><th>УЕ</th><th>Факт, ч</th><th>%</th><th>За выбранный день</th><th>Комментарий дня</th><th>Статус</th><th>Удаление</th>
    </tr></thead>
    <tbody>${tasks.map(t => `<tr data-task-id="${t.id}">
      <td><input class="taskTitleInput autosaveTask" value="${escapeAttr(t.title)}"><div class="muted">${t.unplanned ? 'Внеплановая задача' : escapeHtml(cleanPlanningComment(t.comment || ''))}</div></td>
      <td><input class="plannedInput autosaveTask" type="number" step="0.25" min="0" value="${Number(t.planned_hours || 0)}" ${t.unplanned?'readonly title="УЕ считаются по фактическим часам"':''}></td>
      <td><b>${money(t.ue_value || 0)}</b><div class="muted">×${Number(t.ue_coefficient || 1).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})}</div></td>
      <td><b>${money(t.fact_hours)}</b></td>
      <td><div class="miniProgress"><i style="width:${progressWidth(t.fact_hours, t.planned_hours)}%"></i></div><b>${percent(t.fact_hours, t.planned_hours)}</b></td>
      <td><input class="dayHoursInput autosaveTime" type="number" step="0.25" min="0" value="${t.day_hours == null ? '' : Number(t.day_hours)}" placeholder="0"></td>
      <td><input class="dayCommentInput autosaveTime" value="${escapeAttr(cleanPlanningComment(t.day_comment || ''))}" placeholder="Комментарий"></td>
      <td>${taskStatus(t.fact_hours, t.planned_hours, t.unplanned)}</td>
      <td class="recordActions"><button class="red deleteTask" type="button">Удалить</button></td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}
function bindTaskAutosave() {
  document.querySelectorAll('tr[data-task-id]').forEach(tr => {
    const id = Number(tr.dataset.taskId);
    tr.querySelectorAll('.autosaveTask').forEach(input => {
      input.addEventListener('change', () => saveTaskAuto(tr, id));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    });
    tr.querySelectorAll('.autosaveTime').forEach(input => {
      input.addEventListener('change', () => saveDayAuto(tr, id, true));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    });
    tr.querySelector('.deleteTask').onclick = () => deleteTaskForever(id);
  });
}
async function saveDayAuto(tr, id, loud = false) {
  try {
    tr.classList.add('savingRow');
    await api('/api/planning/time', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ taskId:id, workDate:$('workDate').value, hours:tr.querySelector('.dayHoursInput').value || 0, comment:tr.querySelector('.dayCommentInput').value || '' })
    });
    tr.classList.remove('savingRow');
    tr.classList.add('savedRow');
    setTimeout(() => tr.classList.remove('savedRow'), 700);
    if (loud) toast('Сохранено автоматически');
    await loadOverview();
    await loadHistoryIfReady();
  } catch(err) { tr.classList.remove('savingRow'); toast(err.message); }
}
async function saveTaskAuto(tr, id) {
  try {
    tr.classList.add('savingRow');
    await api('/api/planning/tasks/' + id, {
      method:'PUT', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ title:tr.querySelector('.taskTitleInput').value, plannedHours:tr.querySelector('.plannedInput').value })
    });
    tr.classList.remove('savingRow');
    tr.classList.add('savedRow');
    setTimeout(() => tr.classList.remove('savedRow'), 700);
    toast('Задача сохранена автоматически');
    await loadOverview();
    await loadHistoryIfReady();
  } catch(err) { tr.classList.remove('savingRow'); toast(err.message); }
}
async function deleteTaskForever(id) {
  if (!confirm('Безвозвратно удалить задачу? Все часы и история по этой задаче будут стерты.')) return;
  try { await api('/api/planning/tasks/' + id, { method:'DELETE' }); toast('Задача удалена'); await loadOverview(); await loadHistoryIfReady(); }
  catch(err) { toast(err.message); }
}
async function loadHistoryIfReady() { if ($('historyEmployee')?.value) await loadHistory(); }
function historyParams() {
  const p = new URLSearchParams();
  if ($('historyEmployee').value) p.set('employeeId', $('historyEmployee').value);
  if ($('historyFrom').value) p.set('dateFrom', $('historyFrom').value);
  if ($('historyTo').value) p.set('dateTo', $('historyTo').value);
  return p;
}
async function loadHistory() {
  const employeeId = $('historyEmployee').value;
  if (!employeeId) {
    $('historyTaskList').innerHTML = '<div class="empty">Выберите сотрудника</div>';
    $('historyChart').innerHTML = '';
    if ($('productivityChart')) $('productivityChart').innerHTML = '<div class="empty">Выберите сотрудника</div>';
    for (const id of ['hPlanHours','hFactHours','hDonePercent','hTasksCount','hEarnedUE','hProductivity']) $(id).textContent = '—';
    return;
  }
  const params = historyParams().toString();
  const [data, productivity] = await Promise.all([
    api('/api/planning/history?' + params),
    api('/api/planning/productivity?' + new URLSearchParams({ dateFrom:$('historyFrom').value, dateTo:$('historyTo').value }).toString())
  ]);
  const s = data.summary || {};
  $('hPlanHours').textContent = money(s.planned_hours || 0);
  $('hFactHours').textContent = money(s.fact_hours || 0);
  $('hDonePercent').textContent = percent(s.fact_hours, s.planned_hours);
  $('hTasksCount').textContent = s.tasks_count || 0;
  $('hEarnedUE').textContent = money(s.earned_ue || 0);
  $('hProductivity').textContent = productivityText(s.productivity_pct || 0);
  renderHistoryTasks(data.tasks || []);
  renderHistoryPie(data.tasks || []);
  renderProductivityChart(productivity.employees || []);
}
function renderHistoryTasks(tasks) {
  const box = $('historyTaskList');
  if (!tasks.length) {
    box.innerHTML = '<div class="empty">За выбранный период сотрудник не вносил часы</div>';
    return;
  }
  const grouped = new Map();
  for (const t of tasks) {
    const m = t.work_month || t.task_month || 'Без месяца';
    if (!grouped.has(m)) grouped.set(m, []);
    grouped.get(m).push(t);
  }
  box.innerHTML = [...grouped.entries()].map(([month, items]) => `<div class="historyMonthGroup">
    <h3>${escapeHtml(monthName(month))}</h3>
    ${items.map(t => `<div class="historyTaskLine" data-history-task="${t.id}" data-history-month="${month}">
      <div class="historyTaskMain">
        <div>
          <b>${escapeHtml(t.title)}</b>
          <div class="muted">${t.unplanned ? 'Внеплановая' : 'Плановая'}${cleanPlanningComment(t.comment) ? ' · ' + escapeHtml(cleanPlanningComment(t.comment)) : ''}</div>
        </div>
        <div class="employeeSummaryPills">
          <span class="brandChip">План: <b>${money(t.planned_hours)}</b> ч</span>
          <span class="brandChip">Факт: <b>${money(t.fact_hours)}</b> ч</span>
          <span class="brandChip">УЕ: <b>${money(t.earned_ue || 0)}</b></span>
          <span class="brandChip">Произв.: <b>${productivityText(t.productivity_pct || 0)}</b></span>
          <span class="brandChip">${percent(t.fact_hours, t.planned_hours)}</span>
          <button class="secondary openTaskDays" type="button">Открыть дни</button>
        </div>
      </div>
      <div class="historyTaskDays" data-task-days="${t.id}"></div>
    </div>`).join('')}
  </div>`).join('');
  box.querySelectorAll('.openTaskDays').forEach(btn => {
    btn.onclick = () => toggleTaskDays(Number(btn.closest('.historyTaskLine').dataset.historyTask), btn,btn.closest('.historyTaskLine').dataset.historyMonth);
  });
}
async function toggleTaskDays(taskId, btn,month) {
  const box = btn.closest('.historyTaskLine').querySelector('.historyTaskDays');
  if (!box) return;
  if (box.dataset.open === '1') { box.innerHTML = ''; box.dataset.open = '0'; btn.textContent = 'Открыть дни'; return; }
  const data = await api('/api/planning/history-task-days?' + new URLSearchParams({ taskId, dateFrom:[$('historyFrom').value,month+'-01'].sort().pop(), dateTo:[$('historyTo').value,LocoUE.monthEnd(month)].sort()[0] }).toString());
  const rows = data.entries || [];
  box.dataset.open = '1'; btn.textContent = 'Свернуть дни';
  box.innerHTML = rows.length ? `<div class="tableWrap"><table class="miniHistoryTable"><thead><tr><th>Дата</th><th>Часы</th><th>Что делал / комментарий</th></tr></thead><tbody>${rows.map(r => `<tr><td>${escapeHtml(String(r.work_date).slice(0,10))}</td><td><b>${money(r.hours)}</b></td><td>${escapeHtml(cleanPlanningComment(r.comment || ''))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">За выбранные даты часов по задаче нет</div>';
}
function renderHistoryPie(tasks) {
  const box = $('historyChart');
  const rows = tasks
    .map(t => ({ title: t.title || 'Без названия', hours: Number(t.fact_hours || 0) }))
    .filter(t => t.hours > 0)
    .sort((a,b) => b.hours - a.hours);

  const total = rows.reduce((sum, r) => sum + r.hours, 0);
  if (!rows.length || !total) {
    box.innerHTML = '<div class="empty">Нет данных для круговой диаграммы</div>';
    return;
  }

  const colors = ['#2563eb','#16a34a','#f59e0b','#dc2626','#7c3aed','#0891b2','#ea580c','#65a30d','#be185d','#475569'];
  let start = 0;
  const parts = rows.map((r, i) => {
    const deg = r.hours / total * 360;
    const part = `${colors[i % colors.length]} ${start}deg ${start + deg}deg`;
    start += deg;
    return part;
  });

  box.innerHTML = `<div class="pieWrap">
    <div class="pieChart" style="background:conic-gradient(${parts.join(',')})">
      <div class="pieCenter"><b>${money(total)}</b><span>часов</span></div>
    </div>
    <div class="pieLegend">
      ${rows.map((r, i) => `<div class="pieLegendRow">
        <i style="background:${colors[i % colors.length]}"></i>
        <span>${escapeHtml(r.title)}</span>
        <b>${money(r.hours)} ч · ${percentShare(r.hours, total)}</b>
      </div>`).join('')}
    </div>
  </div>`;
}

function renderProductivityChart(rows) {
  const box = $('productivityChart');
  if (!box) return;
  const list = (rows || []).map(r => ({
    ...r,
    productivity_pct: Number(r.productivity_pct || 0),
    fact_hours: Number(r.fact_hours || 0),
    earned_ue: Number(r.earned_ue || 0),
  })).sort((a,b) => b.productivity_pct - a.productivity_pct || String(a.full_name).localeCompare(String(b.full_name), 'ru'));

  if (!list.length) {
    box.innerHTML = '<div class="empty">Нет сотрудников для сравнения</div>';
    return;
  }
  const scaleMax = Math.max(100, ...list.map(r => r.productivity_pct), 1);
  const baseline = Math.min(100, 100 / scaleMax * 100);
  box.innerHTML = `<div class="productivityLegend"><b>100%</b> — базовый темп</div>` + list.map(r => {
    const width = Math.max(0, Math.min(100, r.productivity_pct / scaleMax * 100));
    return `<div class="productivityRow">
      <div class="productivityName"><b>${escapeHtml(r.full_name)}</b><span>${money(r.fact_hours)} ч · ${money(r.earned_ue)} УЕ</span></div>
      <div class="productivityTrack">
        <i style="width:${width}%"></i>
        <span class="productivityBaseline" style="left:${baseline}%"></span>
      </div>
      <div class="productivityValue">${productivityText(r.productivity_pct)}</div>
    </div>`;
  }).join('');
}

function applyHistoryMonthToPeriod() {
  const ym = $('historyMonth').value;
  if (!ym) return;
  $('historyFrom').value = firstDayOfMonth(ym);
  const last = lastDayOfMonth(ym);
  const today = todayISO();
  $('historyTo').value = ym === currentMonth() && today < last ? today : last;
}
function bindEvents() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = async () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.remove('active'));
    document.querySelectorAll('.screen').forEach(x => x.classList.remove('active'));
    b.classList.add('active'); $(b.dataset.tab).classList.add('active');
    if (b.dataset.tab === 'historyTab') await loadHistoryIfReady();
  });
  $('reloadPlan').onclick = loadOverview;
  $('quickTaskHours').addEventListener('input', updateUECalculator);
  $('employeeFilter').onchange = () => { if ($('employeeFilter').value) $('taskEmployee').value = $('employeeFilter').value; loadOverview(); };
  $('planMonth').onchange = loadOverview;
  $('workDate').onchange = loadOverview;
  $('taskPlannedHours').addEventListener('input', updateUECalculator);
  for (const id of ['ueComplexity','ueUncertainty','ueImpact','ueMulti','ueUrgency']) {
    $(id)?.addEventListener('change', updateUECalculator);
  }
  $('quickTaskForm').onsubmit = async (e) => {
    e.preventDefault();
    const employeeId = $('taskEmployee').value;
    const title = $('quickTaskTitle').value.trim();
    const hours = $('quickTaskHours').value || 0;
    if (!employeeId) return toast('Выберите сотрудника');
    if (!title) return toast('Введите название задачи');
    try {
      await api('/api/planning/tasks', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ employeeId, month:$('planMonth').value, title, plannedHours:0, unplanned:true, comment:'', ueRating:currentUERating(),initialTime:{workDate:$('workDate').value,hours,comment:''} }) });
      $('quickTaskTitle').value = ''; $('quickTaskHours').value = 0; updateUECalculator();
      toast('Внеплановая задача добавлена'); await loadOverview(); await loadHistoryIfReady();
    } catch(err) { toast(err.message); }
  };
  $('taskForm').onsubmit = async (e) => {
    e.preventDefault();
    const employeeId = $('taskEmployee').value;
    if (!employeeId) return toast('Выберите сотрудника');
    try {
      const ue = calcUE();
      await api('/api/planning/tasks', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
        employeeId,
        month:$('planMonth').value,
        title:$('taskTitle').value,
        plannedHours:$('taskPlannedHours').value || 0,
        unplanned:false,
        comment:$('taskComment').value || '',
        ueRating:ue.rating
      }) });
      $('taskForm').reset(); $('taskPlannedHours').value = 0;
      updateUECalculator();
      if ($('employeeFilter').value) $('taskEmployee').value = $('employeeFilter').value;
      toast('Плановая задача добавлена'); await loadOverview(); await loadHistoryIfReady();
    } catch(err) { toast(err.message); }
  };
  $('historyEmployee').onchange = loadHistory;
  $('historyMonth').onchange = () => { applyHistoryMonthToPeriod(); loadHistoryIfReady(); };
  $('historyFrom').onchange = loadHistoryIfReady;
  $('historyTo').onchange = loadHistoryIfReady;
}
async function init() {
  $('planMonth').value = currentMonth();
  $('workDate').value = todayISO();
  $('historyMonth').value = currentMonth();
  $('historyFrom').value = firstDayOfMonth();
  $('historyTo').value = todayISO();
  bindEvents();
  updateUECalculator();
  try {
    await api('/api/health');
    await loadBootstrap();
    if (activeEmployees()[0] && !$('historyEmployee').value) $('historyEmployee').value = activeEmployees()[0].id;
    await loadOverview();
    await loadHistoryIfReady();
  } catch(err) {
    $('dbStatus').textContent = 'База недоступна';
    $('dbStatus').className = 'brandChip bad';
    toast(err.message);
  }
}
init();
