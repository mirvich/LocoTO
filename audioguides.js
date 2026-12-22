'use strict';
const UE=require('./public/ue');
function number(raw) {
  const s=String(raw || '').trim();
  if(!/^\d{1,3}$/.test(s) || Number(s)<1 || Number(s)>999)
    throw Object.assign(new Error('Маркировка аудиогида от 001 до 999'),{status:400});
  return s.padStart(3,'0');
}
const statuses=['В ремонте','У кассиров'];
function recordId(raw) {
  const id=Number(raw);
  if(!Number.isInteger(id) || id<1 || id>2147483647)
    throw Object.assign(new Error('Некорректный номер записи'),{status:400});
  return id;
}
async function inventory(pool) {
  const saved=(await pool.query(`SELECT g.*,g.number AS id,
    (SELECT max(r.performed_at) FROM audio_guide_records r WHERE r.guide_number=g.number AND r.entry_type='failure') AS last_failure,
    (SELECT count(*)::int FROM audio_guide_records r WHERE r.guide_number=g.number AND r.entry_type='failure') AS failures,
    (SELECT max(r.performed_at) FROM audio_guide_records r WHERE r.guide_number=g.number AND r.entry_type='repair') AS last_repair,
    (SELECT count(*)::int FROM audio_guide_records r WHERE r.guide_number=g.number AND r.entry_type='repair') AS repairs
    FROM audio_guides g ORDER BY g.number`)).rows;
  const byNumber=new Map(saved.map(g=>[g.number,g]));
  // Keep the original catalog available before a guide has its first saved record.
  for(let i=1;i<=62;i++) {
    const n=String(i).padStart(3,'0');
    if(!byNumber.has(n)) byNumber.set(n,{id:n,number:n,current_status:null,comment:'',active:true,failures:0,last_failure:null,repairs:0,last_repair:null});
  }
  return [...byNumber.values()].sort((a,b)=>a.number.localeCompare(b.number));
}
async function syncCurrentStatus(c,n) {
  await c.query(`UPDATE audio_guides SET current_status=(
    SELECT status FROM audio_guide_records WHERE guide_number=$1
    ORDER BY performed_at DESC,id DESC LIMIT 1
  ),updated_at=now() WHERE number=$1`,[n]);
}
async function saveEvent(pool,b,type) {
  const n=number(b.number),date=String(b.performedAt || UE.today());
  if(!UE.validDate(date)) throw Object.assign(new Error('Некорректная дата'),{status:400});
  if(!statuses.includes(b.status)) throw Object.assign(new Error('Выберите статус аудиогида'),{status:400});
  const description=String(b.description || '').trim();
  const problemId=type==='failure' && b.problemId ? Number(b.problemId) : null;
  const diagnosis=type==='repair' ? String(b.diagnosis || '').trim() : '';
  const partsUsed=type==='repair' ? String(b.partsUsed || '').trim() : '';
  const repairResult=type==='repair' ? String(b.repairResult || '').trim() : '';
  const failureId=type==='repair' && b.relatedFailureId ? recordId(b.relatedFailureId) : null;
  if(type==='repair' && (!description || !repairResult))
    throw Object.assign(new Error('Опишите выполненные работы и результат проверки'),{status:400});
  if(type==='failure' && !description && !problemId)
    throw Object.assign(new Error('Выберите типовую проблему или опишите поломку'),{status:400});
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`INSERT INTO audio_guides(number)
      SELECT $1 WHERE $1 BETWEEN '001' AND '062' ON CONFLICT DO NOTHING`,[n]);
    const g=(await c.query('SELECT * FROM audio_guides WHERE number=$1 FOR UPDATE',[n])).rows[0];
    if(!g) throw Object.assign(new Error('Добавьте аудиогид на технической странице'),{status:404});
    if(!g.active) throw Object.assign(new Error('Аудиогид отключён на технической странице'),{status:400});
    if(problemId && !(await c.query('SELECT 1 FROM audio_guide_problems WHERE id=$1 AND active=TRUE',[problemId])).rows.length)
      throw Object.assign(new Error('Типовая проблема недоступна. Обновите страницу.'),{status:400});
    if(failureId) {
      const failure=(await c.query(`SELECT performed_at<=$3::date AS repair_date_valid FROM audio_guide_records
        WHERE id=$1 AND guide_number=$2 AND entry_type='failure'`,[failureId,n,date])).rows[0];
      if(!failure) throw Object.assign(new Error('Выбранная поломка не найдена в истории этого аудиогида'),{status:400});
      if(!failure.repair_date_valid)
        throw Object.assign(new Error('Дата ремонта должна быть не раньше даты поломки'),{status:400});
    }
    if(type==='status') {
      const previous=(await c.query(`SELECT status FROM audio_guide_records WHERE guide_number=$1 AND performed_at<=$2
        ORDER BY performed_at DESC,id DESC LIMIT 1`,[n,date])).rows[0];
      if(g.current_status===b.status || previous?.status===b.status) {
        await c.query('COMMIT');
        return null;
      }
    }
    // Historical dates do not rewrite later events.
    const result=await c.query(`INSERT INTO audio_guide_records
      (guide_number,performed_at,entry_type,problem_id,description,status,diagnosis,parts_used,repair_result,failure_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [n,date,type,problemId,description,b.status,diagnosis,partsUsed,repairResult,failureId]);
    await syncCurrentStatus(c,n);
    await c.query('COMMIT');
    return result.rows[0];
  } catch(e) {await c.query('ROLLBACK');throw e;} finally {c.release();}
}
function mountAudioguides(app,pool,wrap,admin) {
  app.get('/api/audioguides',wrap(async(req,res)=>res.json({guides:await inventory(pool),
    problems:(await pool.query('SELECT id,name FROM audio_guide_problems WHERE active=TRUE ORDER BY name')).rows})));
  app.get('/api/audioguides/history',wrap(async(req,res)=>{
    const where=[],args=[];
    const add=(v)=>{args.push(v);return '$'+args.length;};
    if(req.query.number) where.push('r.guide_number='+add(number(req.query.number)));
    for(const [key,op] of [['dateFrom','>='],['dateTo','<=']]) if(req.query[key]) {
      if(!UE.validDate(req.query[key])) return res.status(400).json({error:'Некорректная дата'});
      where.push(`r.performed_at ${op} ${add(req.query[key])}::date`);
    }
    if(req.query.status) {
      if(!statuses.includes(req.query.status)) return res.status(400).json({error:'Некорректный статус'});
      where.push('r.status='+add(req.query.status));
    }
    if(['failure','status','repair'].includes(req.query.type)) where.push('r.entry_type='+add(req.query.type));
    if(req.query.relatedFailureId) where.push('r.failure_id='+add(recordId(req.query.relatedFailureId)));
    res.json((await pool.query(`SELECT r.*,p.name AS problem,f.performed_at AS failure_date,
      f.description AS failure_description,fp.name AS failure_problem,
      (SELECT count(*)::int FROM audio_guide_records repairs WHERE repairs.failure_id=r.id AND repairs.entry_type='repair') AS repair_count
      FROM audio_guide_records r
      LEFT JOIN audio_guide_problems p ON p.id=r.problem_id
      LEFT JOIN audio_guide_records f ON f.id=r.failure_id
      LEFT JOIN audio_guide_problems fp ON fp.id=f.problem_id ${where.length?'WHERE '+where.join(' AND '):''}
      ORDER BY r.performed_at DESC,r.id DESC LIMIT 1000`,args)).rows);
  }));
  app.post('/api/audioguides/records',wrap(async(req,res)=>res.status(201).json(await saveEvent(pool,req.body || {},'failure'))));
  app.post('/api/audioguides/repairs',wrap(async(req,res)=>res.status(201).json(await saveEvent(pool,req.body || {},'repair'))));
  app.post('/api/audioguides/status',wrap(async(req,res)=>{
    const event=await saveEvent(pool,req.body || {},'status');
    if(event) return res.status(201).json(event);
    res.json({unchanged:true});
  }));
  app.delete('/api/audioguides/records/:id',wrap(async(req,res)=>{
    const id=recordId(req.params.id);
    const c=await pool.connect();
    try {
      await c.query('BEGIN');
      // Use the same guide lock as status changes and new failures.
      const guide=(await c.query(`SELECT g.number FROM audio_guides g
        JOIN audio_guide_records r ON r.guide_number=g.number WHERE r.id=$1 FOR UPDATE OF g`,[id])).rows[0];
      if(!guide || !(await c.query('DELETE FROM audio_guide_records WHERE id=$1 RETURNING id',[id])).rows.length) {
        await c.query('ROLLBACK');
        return res.status(404).json({error:'Запись не найдена'});
      }
      await syncCurrentStatus(c,guide.number);
      await c.query('COMMIT');
      res.json({ok:true,id});
    } catch(e) {await c.query('ROLLBACK');throw e;} finally {c.release();}
  }));
  app.get('/api/admin/audio_guides',admin,wrap(async(req,res)=>res.json(await inventory(pool))));
  const save=wrap(async(req,res)=>{
    const b=req.body || {},n=number(req.params.id || b.number);
    if(b.number && number(b.number)!==n) return res.status(400).json({error:'Маркировку изменить нельзя'});
    if(b.current_status && !statuses.includes(b.current_status)) return res.status(400).json({error:'Некорректный статус'});
    const c=await pool.connect();
    try {
      await c.query('BEGIN');
      if(req.params.id) {
        await c.query(`INSERT INTO audio_guides(number)
          SELECT $1 WHERE $1 BETWEEN '001' AND '062' ON CONFLICT DO NOTHING`,[n]);
      } else {
        const added=await c.query(`INSERT INTO audio_guides(number)
          SELECT $1 WHERE $1>'062' ON CONFLICT DO NOTHING RETURNING number`,[n]);
        if(!added.rows.length) throw Object.assign(new Error('Аудиогид с такой маркировкой уже есть. Для восстановления включите «Активен» в его строке.'),{status:409});
      }
      const old=(await c.query('SELECT * FROM audio_guides WHERE number=$1 FOR UPDATE',[n])).rows[0];
      if(!old) throw Object.assign(new Error('Аудиогид не найден'),{status:404});
      const status=b.current_status || null;
      // Do not allow clearing a recorded status, which would lose its current meaning.
      if(old.current_status && !status) throw Object.assign(new Error('Для смены статуса выберите «В ремонте» или «У кассиров»'),{status:400});
      if(status!==old.current_status && status) await c.query(`INSERT INTO audio_guide_records
        (guide_number,performed_at,entry_type,description,status) VALUES($1,$2,'status','Техническая страница',$3)`,[n,UE.today(),status]);
      const r=await c.query(`UPDATE audio_guides SET current_status=$1,comment=$2,active=$3,updated_at=now()
        WHERE number=$4 RETURNING *,number AS id`,[status,String(b.comment || '').trim(),b.active!==false,n]);
      await c.query('COMMIT');res.status(req.params.id?200:201).json(r.rows[0]);
    } catch(e) {await c.query('ROLLBACK');throw e;} finally {c.release();}
  });
  app.post('/api/admin/audio_guides',admin,save);
  app.put('/api/admin/audio_guides/:id',admin,save);
  app.delete('/api/admin/audio_guides/:id',admin,wrap(async(req,res)=>{
    const n=number(req.params.id);
    const result=await pool.query(`INSERT INTO audio_guides(number,active)
      SELECT $1,FALSE WHERE $1 BETWEEN '001' AND '062' OR EXISTS(SELECT 1 FROM audio_guides WHERE number=$1)
      ON CONFLICT(number) DO UPDATE SET active=FALSE,updated_at=now() RETURNING number`,[n]);
    if(!result.rows.length) return res.status(404).json({error:'Аудиогид не найден'});
    res.json({ok:true});
  }));
}
module.exports={mountAudioguides,inventory,saveEvent};
