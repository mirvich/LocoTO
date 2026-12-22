'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createPool}=require('./fixture');
const schema=require('../schema');
test('existing planning rows, inactive dictionaries and comments survive migration unchanged',async t=>{
  const p=await createPool();t.after(()=>p.end());
  await p.query(`INSERT INTO employees(full_name,active) VALUES('Исходный сотрудник',FALSE)`);
  await p.query(`INSERT INTO statuses(name,active) VALUES('Исходный статус',FALSE)`);
  await p.query(`CREATE TABLE planning_tasks(id SERIAL PRIMARY KEY,employee_id INTEGER REFERENCES employees(id),
    month DATE NOT NULL,title TEXT NOT NULL,planned_hours NUMERIC(10,2) NOT NULL DEFAULT 0,
    unplanned BOOLEAN NOT NULL DEFAULT FALSE,comment TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await p.query(`INSERT INTO planning_tasks(employee_id,month,title,comment) VALUES(1,'2026-05-01','Существующая задача','Импортировано из Excel — сохранить комментарий')`);
  const before=(await p.query('SELECT id,employee_id,month,title,comment FROM planning_tasks')).rows;
  const sql=[];
  await schema.inspect({async query(q,args){sql.push(q);return p.query(q,args);}});
  assert.ok(sql.every(q=>q.trim().startsWith('SELECT')));
  await schema.apply(p);await schema.verify(p);
  assert.deepEqual((await p.query('SELECT id,employee_id,month,title,comment FROM planning_tasks')).rows,before);
  assert.equal((await p.query('SELECT active FROM employees WHERE id=1')).rows[0].active,false);
  assert.equal((await p.query('SELECT active FROM statuses WHERE id=1')).rows[0].active,false);
});
test('ambiguous legacy employee links stop migration without deleting any task',async t=>{
  const p=await createPool();t.after(()=>p.end());
  await p.query('CREATE TABLE planning_employees(id SERIAL PRIMARY KEY,full_name TEXT)');
  await p.query(`INSERT INTO planning_employees(full_name) VALUES('Старый справочник')`);
  await p.query(`CREATE TABLE planning_tasks(id SERIAL PRIMARY KEY,employee_id INTEGER REFERENCES planning_employees(id),title TEXT)`);
  await p.query(`INSERT INTO planning_tasks(employee_id,title) VALUES(1,'Старая задача')`);
  const before=(await p.query('SELECT * FROM planning_tasks')).rows;
  const state=await schema.inspect(p);assert.ok(state.problems.length>=1);
  await assert.rejects(schema.apply(p),/справочник|сотрудник/);
  assert.deepEqual((await p.query('SELECT * FROM planning_tasks')).rows,before);
  assert.equal((await p.query("SELECT to_regclass('public.audio_guides') AS t")).rows[0].t,null);
});
test('upgrade from 20261101_01 adds the event section without rewriting old records',async t=>{
 const p=await createPool();t.after(()=>p.end());
 for(const sql of require('../schema-statements.json'))await p.query(sql);
 await p.query('CREATE TABLE locoto_schema_migrations(version TEXT PRIMARY KEY,applied_at TIMESTAMPTZ DEFAULT now())');
 await p.query("INSERT INTO locoto_schema_migrations(version) VALUES('20261101_01')");
 await p.query("INSERT INTO maintenance_records(performed_at,block,comment) VALUES('2026-01-01','Block 19','Сохранить')");
 const before=(await p.query('SELECT id,block,comment FROM maintenance_records')).rows;
 assert.deepEqual((await schema.inspect(p)).pendingVersions,['20261101_02','20261104_01','20261104_02','20261113_01','20261113_02']);
 await schema.apply(p);await schema.verify(p);
 assert.deepEqual((await p.query('SELECT id,block,comment FROM maintenance_records')).rows,before);
 assert.equal((await p.query('SELECT accident_section FROM maintenance_records')).rows[0].accident_section,null);
 assert.equal((await p.query('SELECT count(*)::int AS n FROM locoto_schema_migrations')).rows[0].n,6);
});

test('a partial legacy table is detected before applying any changes',async t=>{
  const p=await createPool();t.after(()=>p.end());
  await p.query('CREATE TABLE cars(id SERIAL PRIMARY KEY,number TEXT UNIQUE)');
  await p.query("INSERT INTO cars(number) VALUES('Существующий автомобиль')");
  const before=(await p.query('SELECT * FROM cars')).rows;
  const {problems}=await schema.inspect(p);
  assert.ok(problems.some(message=>message.includes('структура cars:') && message.includes('model')));
  await assert.rejects(schema.apply(p),/структура cars/);
  assert.deepEqual((await p.query('SELECT * FROM cars')).rows,before);
  assert.equal((await p.query("SELECT to_regclass('public.locoto_schema_migrations') AS t")).rows[0].t,null);
});

test('missing columns and upsert keys are detected even when migration markers exist',async t=>{
  const p=await createPool();t.after(()=>p.end());
  await schema.apply(p);
  await p.query('ALTER TABLE cars DROP COLUMN photo_path');
  await p.query('ALTER TABLE planning_time_entries DROP CONSTRAINT planning_time_entries_task_id_work_date_key');
  const state=await schema.inspect(p);
  assert.equal(state.applied,true);
  assert.ok(state.problems.some(message=>message.includes('cars:') && message.includes('photo_path')));
  assert.ok(state.problems.some(message=>message.includes('planning_time_entries(task_id, work_date)')));
  await assert.rejects(schema.verify(p),/photo_path/);
});

test('audio guide number migration preserves the old catalog and every history row',async t=>{
  const pool=await createPool();t.after(()=>pool.end());
  await schema.apply(pool);
  await pool.query(`ALTER TABLE audio_guides DROP CONSTRAINT audio_guides_number_check,
    ADD CONSTRAINT audio_guides_number_check CHECK (number ~ '^0[0-6][0-9]$' AND number BETWEEN '001' AND '062')`);
  await pool.query("DELETE FROM locoto_schema_migrations WHERE version='20261113_01'");
  await pool.query("INSERT INTO audio_guides(number,current_status,comment,active) VALUES('001','В ремонте','Существующий аудиогид',TRUE),('062','У кассиров','Архивный аудиогид',FALSE)");
  await pool.query(`INSERT INTO audio_guide_records(guide_number,performed_at,entry_type,description,status)
    VALUES('001','2026-10-01','failure','Старая поломка','В ремонте')`);
  const guides=(await pool.query('SELECT * FROM audio_guides ORDER BY number')).rows;
  const history=(await pool.query('SELECT * FROM audio_guide_records ORDER BY id')).rows;
  assert.deepEqual((await schema.inspect(pool)).pendingVersions,['20261113_01']);
  await schema.apply(pool);await schema.apply(pool);await schema.verify(pool);
  assert.deepEqual((await pool.query('SELECT * FROM audio_guides ORDER BY number')).rows,guides);
  assert.deepEqual((await pool.query('SELECT * FROM audio_guide_records ORDER BY id')).rows,history);
  await pool.query("INSERT INTO audio_guides(number) VALUES('063'),('999')");
  for(const value of ['000','1000','63','ABC']) {
    await assert.rejects(pool.query('INSERT INTO audio_guides(number) VALUES($1)',[value]),/check constraint/);
  }
});

test('detailed audio repair migration preserves existing breakdowns and status history',async t=>{
  const pool=await createPool();t.after(()=>pool.end());
  await schema.apply(pool);
  await pool.query(`ALTER TABLE audio_guide_records
    DROP COLUMN diagnosis,DROP COLUMN parts_used,DROP COLUMN repair_result,DROP COLUMN failure_id,
    DROP CONSTRAINT audio_guide_records_entry_type_check,
    ADD CONSTRAINT audio_guide_records_entry_type_check CHECK (entry_type IN ('failure','status'))`);
  await pool.query("DELETE FROM locoto_schema_migrations WHERE version='20261113_02'");
  await pool.query("INSERT INTO audio_guides(number,current_status,comment) VALUES('001','У кассиров','Исходный комментарий')");
  await pool.query(`INSERT INTO audio_guide_records(guide_number,performed_at,entry_type,description,status)
    VALUES('001','2026-10-01','failure','Старая поломка с подробностями','В ремонте'),
          ('001','2026-10-02','status','Выдан кассирам','У кассиров')`);
  const columns='id,guide_number,performed_at,entry_type,problem_id,description,status,created_at';
  const history=(await pool.query('SELECT '+columns+' FROM audio_guide_records ORDER BY id')).rows;
  const guides=(await pool.query('SELECT * FROM audio_guides')).rows;
  assert.deepEqual((await schema.inspect(pool)).pendingVersions,['20261113_02']);
  await schema.apply(pool);await schema.apply(pool);await schema.verify(pool);
  assert.deepEqual((await pool.query('SELECT '+columns+' FROM audio_guide_records ORDER BY id')).rows,history);
  assert.deepEqual((await pool.query('SELECT * FROM audio_guides')).rows,guides);
  const added=(await pool.query('SELECT diagnosis,parts_used,repair_result,failure_id FROM audio_guide_records')).rows;
  assert.ok(added.every(r=>r.diagnosis==='' && r.parts_used==='' && r.repair_result==='' && r.failure_id===null));
});
