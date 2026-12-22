'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('fs');
const path=require('path');
test('original history order and one shared calculator for both task forms',async()=>{
  const publicDir=path.join(__dirname,'../public');
  const dom=new JSDOM(fs.readFileSync(path.join(publicDir,'planning.html'),'utf8'),{runScripts:'outside-only'});
  const w=dom.window;
  w.eval(fs.readFileSync(path.join(publicDir,'ue.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(publicDir,'planning.js'),'utf8').replace(/init\(\);\s*$/,''));
  const rows=[
    {id:2,title:'Первая задача API',work_month:'2026-11',earned_ue:1,fact_hours:5.5,planned_hours:11},
    {id:1,title:'Вторая задача API',work_month:'2026-11',earned_ue:2,fact_hours:22,planned_hours:22},
    {id:3,title:'Предыдущий месяц',work_month:'2026-10',earned_ue:10,fact_hours:55,planned_hours:55}
  ];
  const titles=()=>[...w.document.querySelectorAll('.historyTaskLine')].map(x=>x.querySelector('b').textContent);
  assert.equal(w.document.getElementById('historySort'),null);
  assert.equal(w.document.getElementById('historyDirection'),null);
  w.renderHistoryTasks(rows);
  assert.deepEqual(titles(),['Первая задача API','Вторая задача API','Предыдущий месяц']);
  assert.doesNotMatch(w.document.getElementById('historyTaskList').textContent,/УЕ\s*\/\s*час/);
  assert.equal(w.document.querySelectorAll('.ueCriteria').length,1);
  assert.equal(w.document.querySelectorAll('#quickTaskForm select').length,0);
  assert.equal(w.document.querySelectorAll('.ueCriteria select').length,5);
  w.document.getElementById('taskPlannedHours').value='11';
  w.document.getElementById('quickTaskHours').value='5.5';
  const rating={complexity:'rnd',uncertainty:'unknown',impact:'critical',multi:'3plus',urgency:'critical'};
  for(const [key,value] of Object.entries(rating))w.document.getElementById('ue'+key[0].toUpperCase()+key.slice(1)).value=value;
  w.updateUECalculator();
  assert.equal(w.document.getElementById('ueValue').textContent,'2,00');
  assert.equal(w.document.getElementById('ueUnplannedValue').textContent,'1,00');
  const submitted=[];
  w.fetch=async(url,options)=>{submitted.push(JSON.parse(options.body));return {ok:true,headers:{get:()=> 'application/json'},json:async()=>({id:1})};};
  w.loadOverview=async()=>{};w.loadHistoryIfReady=async()=>{};w.toast=()=>{};
  w.document.getElementById('taskEmployee').innerHTML='<option value="1">Проверочный сотрудник</option>';
  w.document.getElementById('quickTaskTitle').value='Внеплановая проверка';
  w.document.getElementById('taskTitle').value='Плановая проверка';
  w.bindEvents();
  await w.document.getElementById('quickTaskForm').onsubmit({preventDefault(){}});
  await w.document.getElementById('taskForm').onsubmit({preventDefault(){}});
  assert.equal(submitted.length,2);
  assert.deepEqual(submitted[0].ueRating,rating);
  assert.deepEqual(submitted[1].ueRating,rating);
  assert.equal(Number(submitted[0].initialTime.hours),5.5);
  assert.equal(Number(submitted[1].plannedHours),11);
  assert.equal(w.document.getElementById('ueComplexity').value,'rnd');
  dom.window.close();
});

test('audio repair form saves detailed work and opens repairs for a selected breakdown',async t=>{
  const publicDir=path.join(__dirname,'../public');
  const dom=new JSDOM(fs.readFileSync(path.join(publicDir,'audioguides.html'),'utf8'),{
    url:'http://127.0.0.1/audioguides.html',runScripts:'outside-only'
  });
  const w=dom.window;t.after(()=>w.close());
  const doc=w.document;
  const byId=id=>doc.getElementById(id);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const failure={id:1,guide_number:'001',performed_at:'2026-11-01',entry_type:'failure',status:'В ремонте',
    problem:'Нет звука',description:'Звук пропадает после прогрева.'};
  const records=[failure];
  const submissions=[];
  let statusRequests=0,completeRepair;
  const repairResponse=new Promise(resolve=>{completeRepair=resolve;});
  const ok=data=>({ok:true,json:async()=>data});
  w.fetch=async(url,options={})=>{
    if(url==='/api/audioguides'){
      const latest=[...records].sort((a,b)=>b.performed_at.localeCompare(a.performed_at) || b.id-a.id)[0];
      return ok({guides:[{number:'001',active:true,current_status:latest.status,failures:1,
        repairs:records.filter(r=>r.entry_type==='repair').length}],problems:[]});
    }
    if(url.startsWith('/api/audioguides/history?')){
      const params=new URL(url,'http://127.0.0.1').searchParams;
      return ok([...records].reverse().filter(r=>
        (!params.get('type') || r.entry_type===params.get('type')) &&
        (!params.get('relatedFailureId') || String(r.failure_id)===params.get('relatedFailureId'))
      ).map(r=>({...r,repair_count:records.filter(x=>x.failure_id===r.id).length})));
    }
    if(url==='/api/audioguides/status'){statusRequests++;return ok({});}
    assert.equal(url,'/api/audioguides/repairs');
    const body=JSON.parse(options.body);
    submissions.push(body);
    await repairResponse;
    const row={id:2,guide_number:body.number,performed_at:body.performedAt,entry_type:'repair',
      status:body.status,diagnosis:body.diagnosis,description:body.description,parts_used:body.partsUsed,
      repair_result:body.repairResult,failure_id:Number(body.relatedFailureId),
      failure_date:failure.performed_at,failure_description:failure.description,failure_problem:failure.problem};
    records.push(row);
    return ok(row);
  };
  w.eval(fs.readFileSync(path.join(publicDir,'ue.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(publicDir,'audioguides.js'),'utf8'));
  await tick();
  await byId('audioCards').querySelector('button').onclick();
  await byId('audioDevice').querySelector('[data-status="У кассиров"]').onclick();
  assert.ok(byId('audioRepair').classList.contains('active'));
  assert.equal(statusRequests,0);
  await doc.querySelector('[data-tab="audioHistory"]').onclick();
  byId('audioTable').querySelector('[data-repair-failure="1"]').click();
  await tick();
  assert.equal(byId('audioRepairFailure').value,'1');
  assert.ok(byId('audioRepairFailureInfo').textContent.includes(failure.description));
  assert.equal(byId('audioRepairWork').required,true);
  assert.equal(byId('audioRepairResult').required,true);
  const work='Очищены контакты.\nПроверен разъём <script>unexpected()</script>.';
  byId('audioRepairDate').value='2026-11-02';
  byId('audioRepairWork').value=work;
  byId('audioRepairDiagnosis').value='Окисление контактов.';
  byId('audioRepairParts').value='Заменён разъём — 1 шт.';
  byId('audioRepairResult').value='Все дорожки работают после 30 минут проверки.';
  const pending=byId('audioRepairForm').onsubmit({preventDefault(){}});
  await byId('audioRepairForm').onsubmit({preventDefault(){}});
  assert.equal(submissions.length,1);
  assert.equal(byId('audioRepairSubmit').disabled,true);
  completeRepair();
  await pending;
  assert.equal(submissions[0].relatedFailureId,'1');
  assert.equal(submissions[0].description,work);
  assert.equal(submissions[0].partsUsed,'Заменён разъём — 1 шт.');
  assert.ok(byId('audioHistory').classList.contains('active'));
  assert.equal(byId('audioTable').querySelectorAll('script').length,0);
  const details=byId('audioTable').querySelector('.audioRecordDetails');
  details.querySelector('summary').click();
  assert.equal(details.open,true);
  for(const value of [work,'Окисление контактов.','Заменён разъём — 1 шт.','Все дорожки работают после 30 минут проверки.']){
    assert.ok(details.textContent.includes(value));
  }
  byId('audioTable').querySelector('[data-failure-repairs="1"]').click();
  await tick();
  assert.equal(byId('audioHistoryType').value,'repair');
  assert.equal(byId('audioFailureContext').hidden,false);
  assert.equal(byId('audioTable').querySelectorAll('tbody tr').length,1);
  assert.ok(byId('audioTable').textContent.includes(work));
});
