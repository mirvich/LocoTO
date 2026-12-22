'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let guides=[];
let statusPending=false;
let historyRequest=0;
let historyFailure=null;
let repairFailures=[];
let repairFailureRequest=0;
let repairPending=false;
function toast(s){$('toast').textContent=s;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),3000);}
async function api(url,options){
  const r=await fetch(url,options);
  const data=await r.json();
  if(!r.ok)throw new Error(data.error || 'Не удалось выполнить запрос');
  return data;
}
const post=(url,body)=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
async function tab(id){
  document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('active',b.dataset.tab===id));
  document.querySelectorAll('.screen').forEach(s=>s.classList.toggle('active',s.id===id));
  if(id==='audioHistory')await history();
  if(id==='audioRepair')await loadRepairFailures();
}
function cards(){
  const filter=$('audioFilter').value;
  const rows=guides.filter(g=>g.active && (!filter || (filter==='unknown'?!g.current_status:g.current_status===filter)));
  $('audioCards').innerHTML=rows.map(g=>`<button type="button" class="audioCard ${g.current_status==='В ремонте'?'audioRepair':!g.current_status?'audioUnknown':''}" data-number="${g.number}"><b>${g.number}</b><span>${esc(g.current_status || 'Статус не указан')}</span><small>Поломок: ${g.failures || 0}</small></button>`).join('') || '<div class="empty">Нет аудиогидов с выбранным статусом</div>';
  $('audioCards').querySelectorAll('button').forEach(b=>b.onclick=async()=>{$('audioHistoryNumber').value=b.dataset.number;await tab('audioHistory');});
}
async function load(){
  const data=await api('/api/audioguides');guides=data.guides;
  const historyNumber=$('audioHistoryNumber').value;
  for(const id of ['audioNumber','audioRepairNumber']) {
    const current=$(id).value;
    $(id).innerHTML=guides.filter(g=>g.active).map(g=>`<option value="${g.number}">${g.number}</option>`).join('');
    if(current && guides.some(g=>g.active && g.number===current))$(id).value=current;
  }
  $('audioHistoryNumber').innerHTML='<option value="">Все</option>'+guides.map(g=>`<option value="${g.number}">${g.number}${g.active?'':' (отключён)'}</option>`).join('');
  $('audioHistoryNumber').value=historyNumber;
  $('audioProblem').innerHTML='<option value="">Выберите или опишите ниже</option>'+data.problems.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');
  const active=guides.filter(g=>g.active);
  $('audioTotalCount').textContent=active.length;
  $('audioCashierCount').textContent=active.filter(g=>g.current_status==='У кассиров').length;
  $('audioRepairCount').textContent=active.filter(g=>g.current_status==='В ремонте').length;
  $('audioUnknownCount').textContent=active.filter(g=>!g.current_status).length;
  cards();
}
function renderDevice(){
  const panel=$('audioDevice');
  const device=guides.find(g=>g.number===$('audioHistoryNumber').value);
  panel.hidden=!device;
  if(!device)return;

  const statusActions=[
    ['В ремонте','Отправить в ремонт','secondary'],
    ['У кассиров','Вернуть кассирам','primary']
  ];
  panel.innerHTML=`<h3>Аудиогид ${device.number}</h3>
    <p>Сейчас: <b>${esc(device.current_status || 'Статус не указан')}</b> · Поломок: ${device.failures || 0} · Последняя поломка: ${device.last_failure?esc(String(device.last_failure).slice(0,10)):'нет записей'} · Ремонтов: ${device.repairs || 0} · Последний ремонт: ${device.last_repair?esc(String(device.last_repair).slice(0,10)):'нет записей'}</p>
    ${device.comment?'<p>'+esc(device.comment)+'</p>':''}
    <div class="actions">
      ${statusActions.map(([status,label,style])=>`<button type="button" class="${style}" data-status="${status}" ${statusPending || !device.active || device.current_status===status?'disabled':''}>${label}</button>`).join('')}
      <button type="button" class="secondary" id="audioAddFailure" ${device.active?'':'disabled'}>Записать поломку</button>
      <button type="button" class="secondary" id="audioAddRepair" ${device.active?'':'disabled'}>Записать ремонт</button>
    </div>`;
  for(const button of panel.querySelectorAll('[data-status]')) {
    button.onclick=async()=>{
      if(statusPending)return;
      if(button.dataset.status==='У кассиров') {
        try{await openRepair(device.number);}catch(e){toast(e.message);}
        return;
      }
      statusPending=true;
      renderDevice();
      try{
        const result=await post('/api/audioguides/status',{number:device.number,status:button.dataset.status,performedAt:LocoUE.today()});
        toast(result.unchanged?'Этот статус уже указан':'Статус сохранён в истории');
        await load();
        await history();
      }catch(e){toast(e.message);}
      finally{statusPending=false;renderDevice();}
    };
  }
  $('audioAddFailure').onclick=()=>{$('audioNumber').value=device.number;tab('audioNew');};
  $('audioAddRepair').onclick=()=>openRepair(device.number).catch(e=>toast(e.message));
}

function resetHistory(number){
  historyFailure=null;
  $('audioHistoryNumber').value=number;
  for(const id of ['audioFrom','audioTo','audioHistoryStatus','audioHistoryType'])$(id).value='';
}

function renderRepairFailure(){
  const failure=repairFailures.find(r=>String(r.id)===$('audioRepairFailure').value);
  $('audioRepairFailureInfo').hidden=!failure;
  $('audioRepairFailureInfo').innerHTML=failure
    ? `<b>Поломка от ${esc(String(failure.performed_at).slice(0,10))}</b><p>${esc(failure.problem || '')}</p><p class="prewrap">${esc(failure.description || '')}</p>`
    : '';
}

async function loadRepairFailures(){
  const request=++repairFailureRequest;
  const number=$('audioRepairNumber').value;
  const selected=$('audioRepairFailure').value;
  repairFailures=[];
  $('audioRepairFailure').innerHTML='<option value="">Без привязки к поломке</option>';
  renderRepairFailure();
  if(!number)return;
  const rows=await api('/api/audioguides/history?'+new URLSearchParams({number,type:'failure'}));
  if(request!==repairFailureRequest)return;
  repairFailures=rows;
  $('audioRepairFailure').innerHTML='<option value="">Без привязки к поломке</option>'+rows.map(r=>
    `<option value="${r.id}">${esc(String(r.performed_at).slice(0,10))} · ${esc(r.problem || r.description?.slice(0,90) || 'Поломка')}</option>`).join('');
  if(rows.some(r=>String(r.id)===selected))$('audioRepairFailure').value=selected;
  renderRepairFailure();
}

async function openRepair(number,failure=null){
  if(repairPending)return;
  $('audioRepairForm').reset();
  $('audioRepairDate').value=LocoUE.today();
  $('audioRepairNumber').value=number;
  await tab('audioRepair');
  if($('audioRepairNumber').value!==number)return;
  if(failure && !repairFailures.some(r=>r.id===failure.id)) {
    repairFailures.push(failure);
    $('audioRepairFailure').insertAdjacentHTML('beforeend',
      `<option value="${failure.id}">${esc(String(failure.performed_at).slice(0,10))} · ${esc(failure.problem || failure.description?.slice(0,90) || 'Поломка')}</option>`);
  }
  $('audioRepairFailure').value=failure?String(failure.id):'';
  renderRepairFailure();
}

function recordDetails(record){
  const repair=record.entry_type==='repair';
  const fields=repair
    ? [
      ['Поломка из истории',record.failure_id?[
        String(record.failure_date).slice(0,10),record.failure_problem,record.failure_description
      ].filter(Boolean).join(' · '):''],
      ['Диагностика и причина',record.diagnosis],
      ['Выполненные работы',record.description],
      ['Заменённые детали и материалы',record.parts_used],
      ['Результат проверки',record.repair_result]
    ]
    : [[record.entry_type==='failure'?'Подробное описание поломки':'Комментарий',record.description]];
  const text=String(record.description || record.repair_result || 'Сведения о записи');
  const summary=text.length>120?text.slice(0,120)+'…':text;
  return `<details class="audioRecordDetails"><summary>Подробнее · ${esc(summary)}</summary>
    ${fields.filter(([,value])=>value).map(([label,value])=>`<h4>${label}</h4><p>${esc(value)}</p>`).join('')}</details>`;
}

async function showFailureRepairs(record){
  resetHistory(record.guide_number);
  historyFailure=record;
  $('audioHistoryType').value='repair';
  await tab('audioHistory');
}

async function history(){
  const request=++historyRequest;
  renderDevice();
  $('audioFailureContext').hidden=!historyFailure;
  if(historyFailure){
    $('audioFailureContext').innerHTML=`<p>Ремонты по поломке от ${esc(String(historyFailure.performed_at).slice(0,10))} · ${esc(historyFailure.problem || historyFailure.description || 'Поломка')}</p>
      <button type="button" class="secondary" id="audioAllDeviceHistory">Все записи аудиогида</button>`;
    $('audioAllDeviceHistory').onclick=()=>{
      resetHistory($('audioHistoryNumber').value);
      history().catch(e=>toast(e.message));
    };
  }
  const p=new URLSearchParams();
  for(const [id,key] of [['audioHistoryNumber','number'],['audioFrom','dateFrom'],['audioTo','dateTo'],['audioHistoryStatus','status'],['audioHistoryType','type']])if($(id).value)p.set(key,$(id).value);
  if(historyFailure)p.set('relatedFailureId',historyFailure.id);
  const rows=await api('/api/audioguides/history?'+p);
  if(request!==historyRequest)return;
  const table=$('audioTable');
  const types={failure:'Поломка',repair:'Ремонт',status:'Смена статуса'};
  table.innerHTML=`<thead><tr><th>Дата</th><th>Аудиогид</th><th>Запись</th><th>Проблема</th><th>Описание и выполненные работы</th><th>Статус</th><th>Действия</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${esc(String(r.performed_at).slice(0,10))}</td><td><b>${r.guide_number}</b></td><td>${types[r.entry_type] || 'Запись'}</td><td>${esc(r.problem || r.failure_problem || '—')}</td><td>${recordDetails(r)}</td><td><span class="tag ${r.status==='В ремонте'?'red':'green'}">${esc(r.status)}</span></td>
      <td class="recordActions">${r.entry_type==='failure'?`
        <button type="button" class="secondary" data-repair-failure="${r.id}" ${guides.some(g=>g.number===r.guide_number && g.active)?'':'disabled'}>Записать ремонт</button>
        <button type="button" class="secondary" data-failure-repairs="${r.id}">Ремонты (${r.repair_count || 0})</button>`:''}
        <button type="button" class="red" data-delete-id="${r.id}">Удалить</button></td></tr>`).join('')
    || '<tr><td colspan="7" class="empty">Записей пока нет</td></tr>'}</tbody>`;
  for(const button of table.querySelectorAll('[data-repair-failure]')) {
    button.onclick=()=>{
      const record=rows.find(r=>String(r.id)===button.dataset.repairFailure);
      openRepair(record.guide_number,record).catch(e=>toast(e.message));
    };
  }
  for(const button of table.querySelectorAll('[data-failure-repairs]')) {
    button.onclick=()=>showFailureRepairs(rows.find(r=>String(r.id)===button.dataset.failureRepairs)).catch(e=>toast(e.message));
  }
  for(const button of table.querySelectorAll('[data-delete-id]')) {
    button.onclick=async()=>{
      if(!confirm('Удалить эту запись из журнала аудиогидов?'))return;
      button.disabled=true;
      try{
        await api('/api/audioguides/records/'+button.dataset.deleteId,{method:'DELETE'});
        toast('Запись удалена');
        await load();
        await history();
      }catch(e){toast(e.message);}
      finally{button.disabled=false;}
    };
  }
}
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>tab(b.dataset.tab).catch(e=>toast(e.message)));
$('audioFilter').onchange=cards;
for(const id of ['audioHistoryNumber','audioFrom','audioTo','audioHistoryStatus','audioHistoryType'])$(id).onchange=()=>{
  if(id==='audioHistoryNumber' || (id==='audioHistoryType' && $('audioHistoryType').value!=='repair'))historyFailure=null;
  history().catch(e=>toast(e.message));
};
$('audioRepairNumber').onchange=()=>{
  $('audioRepairFailure').value='';
  loadRepairFailures().catch(e=>toast(e.message));
};
$('audioRepairFailure').onchange=renderRepairFailure;
$('audioReload').onclick=async()=>{try{await load();await history();}catch(e){toast(e.message);}};
$('audioForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter || $('audioForm').querySelector('button');button.disabled=true;try{
  await post('/api/audioguides/records',{number:$('audioNumber').value,performedAt:$('audioDate').value,
    status:$('audioStatus').value,problemId:$('audioProblem').value,description:$('audioDescription').value});
  const n=$('audioNumber').value;$('audioDescription').value='';await load();resetHistory(n);
  toast('Поломка сохранена');await tab('audioHistory');
}catch(err){toast(err.message);}finally{button.disabled=false;}};
$('audioRepairForm').onsubmit=async e=>{
  e.preventDefault();
  if(repairPending)return;
  const button=$('audioRepairSubmit');
  repairPending=true;
  button.disabled=true;
  try{
    const number=$('audioRepairNumber').value;
    await post('/api/audioguides/repairs',{
      number,performedAt:$('audioRepairDate').value,status:$('audioRepairStatus').value,
      relatedFailureId:$('audioRepairFailure').value,diagnosis:$('audioRepairDiagnosis').value,
      description:$('audioRepairWork').value,partsUsed:$('audioRepairParts').value,
      repairResult:$('audioRepairResult').value
    });
    $('audioRepairForm').reset();
    $('audioRepairDate').value=LocoUE.today();
    toast('Ремонт сохранён в истории');
    await load();
    resetHistory(number);
    await tab('audioHistory');
  }catch(err){toast(err.message);}
  finally{repairPending=false;button.disabled=false;}
};
for(const id of ['audioDate','audioRepairDate'])$(id).value=LocoUE.today();
load().catch(e=>toast(e.message));
