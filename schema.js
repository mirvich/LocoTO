'use strict';
const statements=require('./schema-statements.json');
const INITIAL_VERSION='20261101_01';
const SECTION_VERSION='20261101_02';
const TURNOUT_VERSION='20261104_01';
const WORK_TYPES_VERSION='20261104_02';
const AUDIO_CATALOG_VERSION='20261113_01';
const AUDIO_REPAIR_VERSION='20261113_02';
const TURNOUT_TABLE_COLUMNS=['id','turnout_id','performed_at','employee_id','kind','result','description','created_at'];
const MIGRATIONS=[
  {version:INITIAL_VERSION,statements},
  {version:SECTION_VERSION,statements:[
    'ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS accident_section TEXT'
  ]},
  {version:TURNOUT_VERSION,statements:[
    'ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS rail_turnout_id TEXT',
    `CREATE TABLE IF NOT EXISTS rail_turnout_repairs (
      id SERIAL PRIMARY KEY,
      turnout_id TEXT NOT NULL,
      performed_at DATE NOT NULL,
      employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      kind TEXT NOT NULL CHECK (kind IN ('inspection','repair','replacement')),
      result TEXT NOT NULL CHECK (result IN ('ok','attention','work')),
      description TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    'CREATE INDEX IF NOT EXISTS idx_rail_turnout_repairs_history ON rail_turnout_repairs(turnout_id,performed_at DESC,id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_maintenance_rail_turnout ON maintenance_records(rail_turnout_id,performed_at DESC) WHERE rail_turnout_id IS NOT NULL'
  ]},
  {version:WORK_TYPES_VERSION,statements:[
    `CREATE TABLE IF NOT EXISTS rail_turnout_work_types (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
      active BOOLEAN NOT NULL DEFAULT TRUE
    )`,
    `INSERT INTO rail_turnout_work_types(code,name) VALUES
      ('inspection','Осмотр'),('repair','Ремонт'),('replacement','Замена')
      ON CONFLICT (code) DO NOTHING`,
    `ALTER TABLE rail_turnout_repairs
      DROP CONSTRAINT IF EXISTS rail_turnout_repairs_kind_check,
      ADD CONSTRAINT rail_turnout_repairs_kind_fk
        FOREIGN KEY (kind) REFERENCES rail_turnout_work_types(code)`
  ]},
  {version:AUDIO_CATALOG_VERSION,statements:[
    `ALTER TABLE audio_guides
      DROP CONSTRAINT IF EXISTS audio_guides_number_check,
      ADD CONSTRAINT audio_guides_number_check
        CHECK (number ~ '^[0-9]{3}$' AND number BETWEEN '001' AND '999')`
  ]},
  {version:AUDIO_REPAIR_VERSION,statements:[
    `ALTER TABLE audio_guide_records
      ADD COLUMN IF NOT EXISTS diagnosis TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS parts_used TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS repair_result TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS failure_id INTEGER REFERENCES audio_guide_records(id) ON DELETE SET NULL`,
    `ALTER TABLE audio_guide_records
      DROP CONSTRAINT IF EXISTS audio_guide_records_entry_type_check,
      ADD CONSTRAINT audio_guide_records_entry_type_check CHECK (entry_type IN ('failure','status','repair'))`,
    'CREATE INDEX IF NOT EXISTS idx_audio_failure_repairs ON audio_guide_records(failure_id,performed_at DESC,id DESC)'
  ]}
];
const VERSION=MIGRATIONS[MIGRATIONS.length-1].version;
const BASE_COLUMNS={
  employees:['id','full_name','role','active'],
  locomotives:['id','number','model','section','comment','active'],
  maintenance_records:['id','performed_at','employee_id','locomotive_id','entry_type_id','status_id','reason_category_id',
    'reason','actions_text','block','downtime','comment','source_sheet','source_row','created_at','updated_at'],
  parts:['id','article','name','unit','balance','min_balance','active'],
  record_actions:['record_id','action_id'],record_parts:['record_id','part_id','qty','comment'],
  entry_types:['id','name','active'],statuses:['id','name','active'],reason_categories:['id','name','active'],actions:['id','name','active']
};
// CREATE TABLE IF NOT EXISTS leaves any older version of the table in place.
const ADDITIONAL_TABLES={
  accident_types:['id','name','active'],
  locomotive_comments:['id','locomotive_id','employee_id','comment','created_at'],
  cars:['id','number','model','section','current_status','comment','active','created_at'],
  part_writeoffs:['id','scope','written_off_at','created_at'],
  car_parts:['id','article','name','unit','balance','min_balance','active','created_at'],
  car_actions:['id','name','active'],
  car_accident_types:['id','name','active'],
  car_reason_categories:['id','name','active'],
  car_entry_types:['id','name','active'],
  car_statuses:['id','name','active'],
  car_records:['id','performed_at','employee_id','car_id','entry_type','status','issue_type',
    'reason','actions_text','place','downtime','comment','source_sheet','created_at','updated_at'],
  car_record_parts:['record_id','part_id','qty','comment'],
  car_comments:['id','car_id','comment','created_at'],
  planning_tasks:['id','employee_id','month','title','planned_hours','unplanned','comment','created_at','updated_at'],
  planning_time_entries:['id','task_id','work_date','hours','comment','created_at','updated_at'],
  audio_guides:['number','current_status','comment','active','updated_at'],
  audio_guide_problems:['id','name','active'],
  audio_guide_records:['id','guide_number','performed_at','entry_type','problem_id','description','status','created_at'],
  planning_templates:['id','employee_id','title','planned_hours','start_month','comment','active',
    'ue_complexity','ue_uncertainty','ue_impact','ue_multi','ue_urgency','created_at','updated_at'],
  planning_template_runs:['template_id','month','task_id','created_at']
};
const ADDED_COLUMNS={
  [INITIAL_VERSION]:{
    locomotives:['current_status'],
    maintenance_records:['accident_type_id','accident_map_x','accident_map_y','is_full_service'],
    cars:['photo_path'],
    car_records:['section','accident_map_x','accident_map_y'],
    planning_tasks:['active','employee_table_migrated','ue_coefficient','ue_value','ue_complexity',
      'ue_uncertainty','ue_impact','ue_multi','ue_urgency']
  },
  [SECTION_VERSION]:{maintenance_records:['accident_section']},
  [TURNOUT_VERSION]:{maintenance_records:['rail_turnout_id']},
  [AUDIO_REPAIR_VERSION]:{audio_guide_records:['diagnosis','parts_used','repair_result','failure_id']}
};
const UNIQUE_KEYS={
  employees:['full_name'],
  locomotives:['number'],
  parts:['article'],
  cars:['number'],
  car_parts:['article'],
  planning_time_entries:['task_id','work_date'],
  planning_template_runs:['month','template_id'],
  audio_guides:['number'],
  rail_turnout_repairs:['id'],
  rail_turnout_work_types:['id'],
  locoto_schema_migrations:['version']
};

async function checkUniqueKeys(db, hasColumns, problems) {
  const {rows}=await db.query(`SELECT t.relname AS table_name, array_agg(a.attname::text) AS columns
    FROM pg_index i
    JOIN pg_class t ON t.oid=i.indrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.attnum
    WHERE n.nspname='public' AND t.relname::text=ANY($1::text[])
      AND i.indisunique AND i.indisvalid AND i.indimmediate
      AND i.indpred IS NULL AND i.indexprs IS NULL AND k.position<=i.indnkeyatts
    GROUP BY t.relname, i.indexrelid`,[Object.keys(UNIQUE_KEYS)]);
  const keys=new Set(rows.map(r=>r.table_name+'.'+r.columns.sort().join(',')));
  for(const [table,columns] of Object.entries(UNIQUE_KEYS)) {
    if(hasColumns(table,columns) && !keys.has(table+'.'+columns.join(',')))
      problems.push(`Нет подходящего ограничения уникальности ${table}(${columns.join(', ')}). Нужна сверка схемы.`);
  }
}

async function inspect(db) {
  const identity=(await db.query(`SELECT current_database() AS database,current_user AS database_user,
    current_schema() AS schema`)).rows[0];
  const problems=[];
  if(identity.schema!=='public')
    problems.push('Рабочей схемой подключения должна быть public. Проверьте DATABASE_URL и search_path.');
  const relations=new Map((await db.query(`SELECT c.relname AS name,c.relkind AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'`))
    .rows.map(r=>[r.name,r.kind]));
  const isTable=name=>['r','p'].includes(relations.get(name));
  const columns=(await db.query(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'`)).rows;
  const columnSet=new Set(columns.map(r=>r.table_name+'.'+r.column_name));
  const hasColumns=(table,names)=>isTable(table) && names.every(name=>columnSet.has(table+'.'+name));
  const checkTable=(table,names,mayCreate=false)=>{
    if(!isTable(table)) {
      if(relations.has(table)) problems.push(`Имя public.${table} занято объектом другого типа. Нужна сверка схемы.`);
      else if(!mayCreate) problems.push(`Нет таблицы public.${table}. Нужна сверка установленной версии.`);
      return;
    }
    const missing=names.filter(name=>!columnSet.has(table+'.'+name));
    if(missing.length)
      problems.push(`Отличается структура ${table}: нет полей ${missing.join(', ')}. Нужна сверка установленной версии.`);
  };
  if(relations.has('locoto_schema_migrations'))
    checkTable('locoto_schema_migrations',['version']);
  const installed=new Set(hasColumns('locoto_schema_migrations',['version'])
    ? (await db.query('SELECT version FROM public.locoto_schema_migrations')).rows.map(r=>r.version)
    : []);
  const pendingVersions=MIGRATIONS.filter(m=>!installed.has(m.version)).map(m=>m.version);
  const applied=!pendingVersions.length;
  for(const [table,names] of Object.entries(BASE_COLUMNS)) checkTable(table,names);
  for(const [table,names] of Object.entries(ADDITIONAL_TABLES)) checkTable(table,names,!installed.has(INITIAL_VERSION));
  checkTable('rail_turnout_repairs',TURNOUT_TABLE_COLUMNS,!installed.has(TURNOUT_VERSION));
  checkTable('rail_turnout_work_types',['id','code','name','active'],!installed.has(WORK_TYPES_VERSION));
  for(const [version,tables] of Object.entries(ADDED_COLUMNS)) {
    if(!installed.has(version)) continue;
    for(const [table,names] of Object.entries(tables)) {
      if(isTable(table)) checkTable(table,names);
    }
  }
  await checkUniqueKeys(db,hasColumns,problems);

  if(hasColumns('planning_tasks',['employee_id'])) {
    const foreign=(await db.query(`SELECT c.confrelid::regclass::text AS target
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
      WHERE c.conrelid='public.planning_tasks'::regclass AND c.contype='f' AND a.attname='employee_id'`)).rows;
    if(foreign.some(r=>!['employees','public.employees'].includes(r.target)))
      problems.push('Задачи ссылаются на старый справочник сотрудников. Нужна отдельная сверка соответствий; данные не изменены.');
    if(hasColumns('employees',['id'])) {
      const orphan=await db.query(`SELECT count(*)::int AS n FROM public.planning_tasks t
        WHERE NOT EXISTS(SELECT 1 FROM public.employees e WHERE e.id=t.employee_id)`);
      if(orphan.rows[0].n) problems.push(`Задач без сотрудника: ${orphan.rows[0].n}. Автоматическое удаление запрещено.`);
    }
    if(hasColumns('planning_tasks',['employee_table_migrated'])) {
      const pending=await db.query('SELECT count(*)::int AS n FROM public.planning_tasks WHERE employee_table_migrated IS NOT TRUE');
      if(pending.rows[0].n) problems.push(`Задач с неподтверждённым справочником сотрудников: ${pending.rows[0].n}. Нужна сверка перед обновлением.`);
    } else if(!foreign.length) {
      const n=await db.query('SELECT count(*)::int AS n FROM public.planning_tasks');
      if(n.rows[0].n) problems.push('Связь задач с сотрудниками не определена. Нужна проверка установленной версии.');
    }
  }
  if(hasColumns('car_record_parts',['part_id'])) {
    const bad=await db.query(`SELECT 1 FROM pg_constraint WHERE conrelid='public.car_record_parts'::regclass
      AND contype='f' AND confrelid=to_regclass('public.parts')`);
    if(bad.rows.length) problems.push('Запчасти автомобилей ссылаются на справочник ЖД. Нужна отдельная сверка, связи и данные сохранены.');
    if(hasColumns('car_parts',['id'])) {
      const orphan=await db.query(`SELECT count(*)::int AS n FROM public.car_record_parts rp
        WHERE NOT EXISTS(SELECT 1 FROM public.car_parts p WHERE p.id=rp.part_id)`);
      if(orphan.rows[0].n) problems.push(`Записей автомобилей с неизвестным артикулом: ${orphan.rows[0].n}. Нужна сверка без удаления.`);
    } else if(!isTable('car_parts')) {
      const existing=await db.query('SELECT 1 FROM public.car_record_parts LIMIT 1');
      if(existing.rows.length)
        problems.push('Есть записи запчастей автомобилей, но нет справочника car_parts. Нужна сверка без переназначения.');
    }
  }
  const pending=[];
  if(pendingVersions.includes(INITIAL_VERSION))
    pending.push('Недостающие поля и таблицы для полного ТО, аудиогидов, шаблонов задач и прежних функций');
  if(pendingVersions.includes(SECTION_VERSION))
    pending.push('Секция происшествия для карты аварий');
  if(pendingVersions.includes(TURNOUT_VERSION))
    pending.push('Привязка аварий к стрелкам и журнал ремонта стрелок');
  if(pendingVersions.includes(WORK_TYPES_VERSION))
    pending.push('Редактируемый справочник видов работ по стрелкам');
  if(pendingVersions.includes(AUDIO_CATALOG_VERSION))
    pending.push('Расширение маркировки аудиогидов до 999 для добавления устройств');
  if(pendingVersions.includes(AUDIO_REPAIR_VERSION))
    pending.push('Подробные записи ремонта аудиогидов и связь с поломкой');
  return {version:VERSION,...identity,applied,problems,pendingVersions,pending};
}
async function apply(pool) {
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(64110301)');
    let state=await inspect(client);
    if(state.problems.length) throw new Error(state.problems.join('\n'));
    if(!state.applied) {
      await client.query(`CREATE TABLE IF NOT EXISTS locoto_schema_migrations(
        version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      for(const migration of MIGRATIONS.filter(m=>state.pendingVersions.includes(m.version))){
        for(const sql of migration.statements) await client.query(sql);
        await client.query('INSERT INTO locoto_schema_migrations(version) VALUES($1)',[migration.version]);
      }
      state=await inspect(client);
      if(state.problems.length || !state.applied)
        throw new Error(state.problems.join('\n') || 'Не удалось подтвердить обновление схемы.');
    }
    await client.query('COMMIT');
    return state;
  } catch(err) { await client.query('ROLLBACK'); throw err; }
  finally {client.release();}
}
async function verify(pool) {
  const state=await inspect(pool);
  if(state.problems.length || !state.applied) throw new Error([
    ...state.problems,!state.applied ? 'Обновление схемы не применено. Сначала выполните node migrate.js --check, затем --apply после резервного копирования.' : ''
  ].filter(Boolean).join('\n'));
}
module.exports={VERSION,inspect,apply,verify};
