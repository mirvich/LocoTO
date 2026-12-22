'use strict';
const $ = id => document.getElementById(id);
const results = { ok: 'Исправна', attention: 'Требует внимания', work: 'В работе' };
const sections = LocoRailLayout.sections;
const requested = LocoRailLayout.turnout(new URLSearchParams(location.search).get('turnout'));
let section = requested?.section || sections[0];
let selected = '';
let diagram;
let sectionData;
let sectionRequest = 0;
let detailRequest = 0;
let toastTimer;

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}
async function api(url, body) {
  const response = await fetch(url, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить данные.');
  return data;
}
function date(value) {
  return value ? String(value).slice(0, 10) : '—';
}
function needsAttention(row) {
  return row?.last_result === 'attention' || row?.last_result === 'work';
}
function renderSection() {
  const board = LocoRailLayout.layouts[section];
  const summaries = new Map((sectionData?.turnouts || []).map(row => [row.id, row]));
  const turnoutCounts = new Map([...summaries].map(([id, row]) => [id, Number(row.accident_count)]));
  const attention = new Set([...summaries].filter(([, row]) => needsAttention(row)).map(([id]) => id));
  const onlyProblems = $('turnoutProblems').checked;
  $('turnoutTotal').textContent = board.turnouts.length;
  $('turnoutAffected').textContent = [...turnoutCounts.values()].filter(value => value > 0).length;
  $('turnoutAccidentCount').textContent = [...turnoutCounts.values()].reduce((sum, value) => sum + value, 0);
  $('turnoutAttentionCount').textContent = attention.size;
  const sorted = [...board.turnouts].sort((a, b) =>
    (turnoutCounts.get(b.id) || 0) - (turnoutCounts.get(a.id) || 0) ||
    a.name.localeCompare(b.name, 'ru', { numeric: true }));
  const names = [...board.turnouts].sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  $('turnoutSelect').replaceChildren(new Option('Выберите стрелку', ''), ...names.map(item => new Option(item.name, item.id)));
  $('turnoutSelect').value = selected;
  diagram = LocoRailDiagram.render($('turnoutDiagram'), section, {
    turnoutCounts, attention, onlyProblems, turnoutId: selected,
    onTurnout: item => openTurnout(item.id).catch(error => toast(error.message)),
  });
  const tbody = $('turnoutRows');
  tbody.replaceChildren();
  for (const turnout of sorted) {
    const row = summaries.get(turnout.id);
    if (onlyProblems && !row?.accident_count && !needsAttention(row)) continue;
    const tr = tbody.insertRow();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary turnoutTableButton';
    button.textContent = turnout.name;
    button.onclick = async () => {
      try {
        await openTurnout(turnout.id, true);
        $('turnoutDetail').scrollIntoView({ block: 'start' });
      } catch (error) { toast(error.message); }
    };
    tr.insertCell().append(button);
    for (const value of [row?.accident_count || 0, row?.repair_count || 0, date(row?.last_repair), results[row?.last_result] || '—'])
      tr.insertCell().textContent = value;
  }
  if (!tbody.rows.length) {
    const empty = tbody.insertRow().insertCell();
    empty.colSpan = 5;
    empty.className = 'empty';
    empty.textContent = 'В этой секции нет отмеченных проблемных стрелок.';
  }
}
function renderHistory(container, rows, kind) {
  container.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'Записей пока нет.';
    container.append(empty);
    return;
  }
  for (const row of rows) {
    const article = document.createElement('article');
    const heading = document.createElement('b');
    const repair = kind === 'repair';
    heading.textContent = [date(row.performed_at),
      repair ? row.kind_name : (row.accident_type || 'Авария'),
      repair ? results[row.result] : row.locomotive,
    ].filter(Boolean).join(' · ');
    article.append(heading);
    const lines = repair ? [row.employee, row.description] :
      [row.block && 'Блок: ' + row.block, row.reason, row.actions_text && 'После аварии: ' + row.actions_text, row.comment];
    for (const value of lines.filter(Boolean)) {
      const line = document.createElement('p');
      line.textContent = value;
      article.append(line);
    }
    container.append(article);
  }
}
async function openTurnout(id, focus = false) {
  const serial = ++detailRequest;
  const item = LocoRailLayout.turnout(id);
  const previous = selected;
  selected = item?.section === section ? id : '';
  if (selected !== previous) {
    $('turnoutRepairDescription').value = '';
    if ($('turnoutProblems').checked && diagram) renderSection();
  }
  $('turnoutSelect').value = selected;
  diagram?.select(null, selected);
  if (selected && focus) diagram?.focus(selected);
  $('turnoutDetailBody').hidden = true;
  $('turnoutRepairForm').hidden = true;
  $('turnoutHistoryLink').hidden = !selected;
  $('turnoutDetailTitle').textContent = selected ? 'Стрелка ' + item.name : 'История стрелки';
  $('turnoutSelection').textContent = selected ? 'Выбрана стрелка ' + item.name : 'Выберите стрелку на карте или в списке.';
  $('turnoutRepairHint').textContent = selected ? section + ' · ' + item.name : 'Выберите стрелку.';
  $('turnoutDetailStatus').textContent = selected ? 'Загружается история…' : 'Выберите стрелку, чтобы увидеть её работы и аварии.';
  if (!selected) return;
  try {
    const data = await api('/api/rail/turnouts/' + encodeURIComponent(id));
    if (serial !== detailRequest) return;
    const last = data.repairs[0];
    $('turnoutDetailStatus').textContent = [
      section, item.shape === 'doubleSlip' ? 'Перекрёстная стрелка' : 'Стрелка',
      'Аварий: ' + data.accidents.length, 'Работ: ' + data.repairs.length,
      last && results[last.result],
    ].filter(Boolean).join(' · ');
    renderHistory($('turnoutRepairHistory'), data.repairs, 'repair');
    renderHistory($('turnoutAccidentHistory'), data.accidents, 'accident');
    $('turnoutDetailBody').hidden = false;
    $('turnoutRepairForm').hidden = false;
  } catch (error) {
    if (serial === detailRequest) $('turnoutDetailStatus').textContent = error.message;
  }
}
async function loadSection(nextSection, id = '') {
  const serial = ++sectionRequest;
  section = nextSection;
  sectionData = null;
  $('turnoutSection').value = section;
  await openTurnout('');
  renderSection();
  try {
    const data = await api('/api/rail/turnouts?section=' + encodeURIComponent(section));
    if (serial !== sectionRequest) return;
    sectionData = data;
    const select = $('turnoutRepairEmployee');
    const employee = select.value;
    select.replaceChildren(new Option('Не указан', ''), ...data.employees.map(row => new Option(row.full_name, row.id)));
    if (data.employees.some(row => String(row.id) === employee)) select.value = employee;
    const kind = $('turnoutRepairKind');
    const currentKind = kind.value;
    kind.replaceChildren(new Option(data.workTypes.length ? 'Выберите вид работы' : 'Добавьте вид работы на технической странице', ''),
      ...data.workTypes.map(row => new Option(row.name, row.code)));
    if (data.workTypes.some(row => row.code === currentKind)) kind.value = currentKind;
    else if (data.workTypes.some(row => row.code === 'repair')) kind.value = 'repair';
    renderSection();
    const target = selected || id;
    await openTurnout(target, Boolean(target));
  } catch (error) {
    if (serial === sectionRequest) toast(error.message);
  }
}

$('turnoutSection').replaceChildren(...sections.map(value => new Option(value, value)));
$('turnoutSection').onchange = () => loadSection($('turnoutSection').value);
$('turnoutSelect').onchange = () => openTurnout($('turnoutSelect').value, true);
$('turnoutProblems').onchange = renderSection;
$('turnoutRepairDate').value = LocoUE.today();
$('turnoutRepairForm').onsubmit = async event => {
  event.preventDefault();
  const id = selected;
  if (!id) return;
  const button = $('turnoutRepairSave');
  button.disabled = true;
  try {
    await api('/api/rail/turnouts/' + encodeURIComponent(id) + '/repairs', {
      performedAt: $('turnoutRepairDate').value,
      employeeId: $('turnoutRepairEmployee').value,
      kind: $('turnoutRepairKind').value,
      result: $('turnoutRepairResult').value,
      description: $('turnoutRepairDescription').value,
    });
    if (selected === id) {
      $('turnoutRepairDescription').value = '';
      await loadSection(section, id);
    }
    toast('Работа записана.');
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
};
loadSection(section, requested?.id);
