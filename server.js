const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool, types } = require('pg');
// DATE is a calendar date, independent of the server's local time zone.
types.setTypeParser(1082, value => value);

const UE = require('./public/ue');
const RailMap=require('./public/rail-map');
const RailLayout=require('./public/rail-layout');
const {accidentSQL,getRailStats}=require('./rail_stats');

function createApp(pool, config = {}) {
const app = express();
const ADMIN_TOKEN = config.adminToken || process.env.ADMIN_TOKEN;
const SITE_LOGIN = config.siteLogin || process.env.SITE_LOGIN;
const SITE_PASSWORD = config.sitePassword || process.env.SITE_PASSWORD;
if (!SITE_LOGIN || !SITE_PASSWORD) throw new Error('Для входа задайте SITE_LOGIN и SITE_PASSWORD в окружении.');
const SITE_SESSION_TTL = 1000 * 60 * 60 * 24 * 30;
const SITE_SESSIONS = new Map();


app.use(express.json({ limit: '5mb' }));

// Read-only integration routes bypass the website login and require a separate secret URL key.
require('./stats_integration').mountIntegration(app, pool);

function parseCookies(req) {
  const raw = String(req.headers.cookie || '');
  const result = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    result[decodeURIComponent(part.slice(0, idx).trim())] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return result;
}

function validSiteSession(req) {
  const token = parseCookies(req).loco_site_session;
  if (!token) return false;
  const expires = SITE_SESSIONS.get(token);
  if (!expires || expires < Date.now()) {
    if (token) SITE_SESSIONS.delete(token);
    return false;
  }
  return true;
}

app.get('/api/auth/status', (req, res) => {
  res.json({ authenticated: validSiteSession(req) });
});

app.post('/api/auth/login', (req, res) => {
  const login = String(req.body?.login || '');
  const password = String(req.body?.password || '');
  if (login !== SITE_LOGIN || password !== SITE_PASSWORD) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  SITE_SESSIONS.set(token, Date.now() + SITE_SESSION_TTL);
  res.setHeader('Set-Cookie', `loco_site_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SITE_SESSION_TTL / 1000)}`);
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req).loco_site_session;
  if (token) SITE_SESSIONS.delete(token);
  res.setHeader('Set-Cookie', 'loco_site_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.use((req, res, next) => {
  const publicPaths = new Set(['/login.html', '/style.css', '/layout.css', '/maket_logo.png', '/api/auth/login', '/api/auth/status']);
  if (publicPaths.has(req.path)) return next();
  if (validSiteSession(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Требуется вход на сайт' });
  return res.redirect('/login.html');
});

app.use(express.static(path.join(__dirname, 'public')));

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function requireAdmin(req, res, next) {
  const token = req.headers['x-admin-token'];
  if (!ADMIN_TOKEN || !token || token !== ADMIN_TOKEN) {
    return res.status(401).json({ error: 'Неверный технический пароль' });
  }
  next();
}

function asBool(v, fallback = true) {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fallback;
}

function csvCell(value) {
  const s = value == null ? '' : String(value);
  return '"' + s.replace(/"/g, '""') + '"';
}

function htmlCell(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(value) {
  return value ? String(value).slice(0, 10) : '';
}

function parsePartInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return { article: '', name: '' };
  const parts = text.split(/\s+[—-]\s+/);
  const article = (parts[0] || text).trim();
  const name = parts.length > 1 ? parts.slice(1).join(' — ').trim() : '';
  return { article, name };
}

async function ensurePart(client, partBody) {
  if (partBody.partId) return Number(partBody.partId);
  const parsed = parsePartInput(partBody.article || partBody.partText || partBody.text);
  if (!parsed.article) return null;
  const result = await client.query(
    `INSERT INTO parts(article, name, unit, active)
     VALUES($1, $2, 'шт', TRUE)
     ON CONFLICT(article) DO UPDATE SET
       name = COALESCE(NULLIF(parts.name, ''), EXCLUDED.name),
       active = TRUE
     RETURNING id`,
    [parsed.article, parsed.name]
  );
  return result.rows[0].id;
}

async function ensureCarPart(client, partBody) {
  if (partBody.partId) return Number(partBody.partId);
  const parsed = parsePartInput(partBody.article || partBody.partText || partBody.text);
  if (!parsed.article) return null;
  const result = await client.query(
    `INSERT INTO car_parts(article, name, unit, active)
     VALUES($1, $2, 'шт', TRUE)
     ON CONFLICT(article) DO UPDATE SET
       name = COALESCE(NULLIF(car_parts.name, ''), EXCLUDED.name),
       active = TRUE
     RETURNING id`,
    [parsed.article, parsed.name]
  );
  return result.rows[0].id;
}

function parseLocomotiveInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return { number: '', model: '', section: '' };
  const parts = text.split(/\s+[—-]\s+/).map(x => x.trim()).filter(Boolean);
  return {
    number: parts[0] || text,
    model: parts[1] || '',
    section: parts[2] || '',
  };
}

async function ensureLocomotive(client, body) {
  if (body.locomotiveId) return Number(body.locomotiveId);
  const parsed = parseLocomotiveInput(body.locomotiveText || body.locomotive || body.locoText);
  if (!parsed.number) return null;
  const existing = await client.query(
    `SELECT id FROM locomotives
     WHERE lower(number) = lower($1)
        OR lower(concat(number, ' — ', COALESCE(model,''), ' — ', COALESCE(section,''))) = lower($2)
     LIMIT 1`,
    [parsed.number, body.locomotiveText || parsed.number]
  );
  if (existing.rows[0]) return existing.rows[0].id;
  const result = await client.query(
    `INSERT INTO locomotives(number, model, section, current_status, active)
     VALUES($1, $2, $3, 'На макете', TRUE)
     ON CONFLICT(number) DO UPDATE SET active = TRUE
     RETURNING id`,
    [parsed.number, parsed.model, parsed.section]
  );
  return result.rows[0].id;
}

function mapRecordStatusToLocoStatus(statusName) {
  const name = String(statusName || '').toLowerCase();
  if (!name) return null;
  if (name.includes('поставлен') || name.includes('вернуть') || name.includes('закрыто') || name.includes('макет')) return 'На макете';
  if (name.includes('запас')) return 'В запасе';
  if (name.includes('ожидает') || name.includes('запчаст')) return 'Ожидает запчасти';
  if (name.includes('вышел') || name.includes('неисправ') || name.includes('снять с эксплуатации')) return 'Вышел из строя';
  if (name.includes('ремонт') || name.includes('снят')) return 'На ремонте';
  if (name.includes('провер')) return 'Требует проверки';
  return statusName;
}

function normalizeMonth(value) {
  const ym=String(value || UE.today().slice(0,7)).slice(0,7);
  if(!UE.validDate(ym+'-01')) throw Object.assign(new Error('Некорректный месяц'),{status:400});
  return ym+'-01';
}
function normalizeWorkDate(value) {
  const d=String(value || UE.today());
  if(!UE.validDate(d)) throw Object.assign(new Error('Некорректная дата'),{status:400});
  return d;
}

function statsFilters(query, mode = 'records') {
  const where = [];
  const params = [];
  const add = (value) => { params.push(value); return `$${params.length}`; };
  if (query.dateFrom) where.push(`r.performed_at >= ${add(query.dateFrom)}::date`);
  if (query.dateTo) where.push(`r.performed_at <= ${add(query.dateTo)}::date`);
  if (query.section) where.push(`COALESCE(NULLIF(r.accident_section,''),l.section) = ${add(query.section)}`);
  if (query.entryTypeId) where.push(`r.entry_type_id = ${add(Number(query.entryTypeId))}`);
  if (query.accidentTypeId) where.push(`r.accident_type_id = ${add(Number(query.accidentTypeId))}`);
  return { whereSql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

function sectionFilterOnly(query) {
  const where = ['l.active = TRUE'];
  const params = [];
  if (query.section) { params.push(query.section); where.push(`l.section = $${params.length}`); }
  return { whereSql: 'WHERE ' + where.join(' AND '), params };
}

async function dictionaries(client = pool) {
  const [employees, locomotives, parts, cats, actions, accidentTypes, entryTypes, statuses] = await Promise.all([
    client.query('SELECT id, full_name, role, active FROM employees ORDER BY active DESC, full_name'),
    client.query('SELECT id, number, model, section, comment, current_status, active FROM locomotives ORDER BY active DESC, number'),
    client.query('SELECT id, article, name, unit, balance, min_balance, active FROM parts ORDER BY active DESC, article'),
    client.query('SELECT id, name, active FROM reason_categories ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM actions ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM accident_types ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM entry_types ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM statuses ORDER BY active DESC, name'),
  ]);
  return {
    employees: employees.rows,
    locomotives: locomotives.rows,
    parts: parts.rows,
    reasonCategories: cats.rows,
    actions: actions.rows,
    accidentTypes: accidentTypes.rows,
    entryTypes: entryTypes.rows,
    statuses: statuses.rows,
  };
}

async function loadRecordDetails(recordIds) {
  if (!recordIds.length) return { partsByRecord: {}, actionsByRecord: {} };
  const parts = await pool.query(
    `SELECT rp.record_id, rp.qty, rp.comment, p.id AS part_id, p.article, p.name, p.unit
     FROM record_parts rp
     JOIN parts p ON p.id = rp.part_id
     WHERE rp.record_id = ANY($1::int[])
     ORDER BY p.article`,
    [recordIds]
  );
  const actions = await pool.query(
    `SELECT ra.record_id, a.id AS action_id, a.name
     FROM record_actions ra
     JOIN actions a ON a.id = ra.action_id
     WHERE ra.record_id = ANY($1::int[])
     ORDER BY a.name`,
    [recordIds]
  );
  const partsByRecord = {};
  const actionsByRecord = {};
  for (const p of parts.rows) {
    (partsByRecord[p.record_id] ||= []).push(p);
  }
  for (const a of actions.rows) {
    (actionsByRecord[a.record_id] ||= []).push(a);
  }
  return { partsByRecord, actionsByRecord };
}

async function recordsQuery(query, forExport = false) {
  const where = [];
  const params = [];
  const add = (value) => { params.push(value); return `$${params.length}`; };

  if (query.dateFrom) where.push(`r.performed_at >= ${add(query.dateFrom)}::date`);
  if (query.dateTo) where.push(`r.performed_at <= ${add(query.dateTo)}::date`);
  if (query.locomotiveId) where.push(`r.locomotive_id = ${add(Number(query.locomotiveId))}`);
  if (query.employeeId) where.push(`r.employee_id = ${add(Number(query.employeeId))}`);
  if (query.entryTypeId) where.push(`r.entry_type_id = ${add(Number(query.entryTypeId))}`);
  if (query.statusId) where.push(`r.status_id = ${add(Number(query.statusId))}`);
  if (query.section) where.push(`COALESCE(NULLIF(r.accident_section,''),l.section) = ${add(query.section)}`);
  if (query.accidentTypeId) where.push(`r.accident_type_id = ${add(Number(query.accidentTypeId))}`);
  if (query.q) {
    const q = `%${query.q}%`;
    where.push(`(
      r.reason ILIKE ${add(q)} OR r.actions_text ILIKE ${add(q)} OR r.comment ILIKE ${add(q)} OR r.block ILIKE ${add(q)} OR
      l.number ILIKE ${add(q)} OR l.model ILIKE ${add(q)} OR l.section ILIKE ${add(q)} OR
      EXISTS (SELECT 1 FROM accident_types at WHERE at.id = r.accident_type_id AND at.name ILIKE ${add(q)}) OR
      EXISTS (SELECT 1 FROM record_parts rp JOIN parts p ON p.id = rp.part_id WHERE rp.record_id = r.id AND (p.article ILIKE ${add(q)} OR p.name ILIKE ${add(q)}))
    )`);
  }
  const limit = forExport ? 50000 : Math.min(Number(query.limit || 300), 1000);
  params.push(limit);
  const sql = `
    SELECT
      r.id, r.performed_at, r.is_full_service, r.accident_section, r.rail_turnout_id, r.reason, r.actions_text, r.block, r.downtime, r.comment, r.accident_map_x, r.accident_map_y,
      r.source_sheet, r.source_row, r.created_at, r.updated_at,
      e.id AS employee_id, e.full_name AS employee,
      l.id AS locomotive_id, l.number AS loco_number, l.model, l.section,
      et.id AS entry_type_id, CASE WHEN ${accidentSQL()} THEN 'Авария' ELSE et.name END AS entry_type,
      st.id AS status_id, st.name AS status,
      rc.id AS reason_category_id, rc.name AS reason_category,
      at.id AS accident_type_id, at.name AS accident_type
    FROM maintenance_records r
    LEFT JOIN employees e ON e.id = r.employee_id
    LEFT JOIN locomotives l ON l.id = r.locomotive_id
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    LEFT JOIN statuses st ON st.id = r.status_id
    LEFT JOIN reason_categories rc ON rc.id = r.reason_category_id
    LEFT JOIN accident_types at ON at.id = r.accident_type_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY r.performed_at DESC, r.id DESC
    LIMIT $${params.length}
  `;
  const result = await pool.query(sql, params);
  const ids = result.rows.map(r => r.id);
  const details = await loadRecordDetails(ids);
  return result.rows.map(r => ({
    ...r,
    parts: details.partsByRecord[r.id] || [],
    actions: details.actionsByRecord[r.id] || [],
  }));
}

app.get('/api/health', asyncRoute(async (req, res) => {
  const db = await pool.query('SELECT now() AS now');
  res.json({ ok: true, version:require('./package.json').version, dbTime: db.rows[0].now });
}));

app.get('/api/bootstrap', asyncRoute(async (req, res) => {
  const dict = await dictionaries();
  const totals = await pool.query(`
    SELECT
      (SELECT count(*) FROM maintenance_records) AS records,
      (SELECT count(*) FROM locomotives WHERE active) AS locomotives,
      (SELECT count(*) FROM parts WHERE active) AS parts
  `);
  res.json({ ...dict, totals: totals.rows[0] });
}));

app.get('/api/records', asyncRoute(async (req, res) => {
  const rows = await recordsQuery(req.query);
  res.json(rows);
}));

app.post('/api/records', asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (!body.performedAt) return res.status(400).json({ error: 'Не указана дата' });
  if (!body.locomotiveId && !String(body.locomotiveText || '').trim()) return res.status(400).json({ error: 'Не указан локомотив' });

  const actionIds = Array.isArray(body.actionIds) ? body.actionIds.map(Number).filter(Boolean) : [];
  const parts = Array.isArray(body.parts)
    ? body.parts.filter(p => (p.partId || p.article || p.partText || p.text) && Number(p.qty) > 0)
    : [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if(body.entryKind && !['service','accident'].includes(body.entryKind))
      throw Object.assign(new Error('Некорректный вид записи'),{status:400});
    let type;
    if(body.entryKind==='accident') {
      type=(await client.query("SELECT id,name FROM entry_types WHERE active=TRUE AND lower(btrim(name))='авария' ORDER BY id LIMIT 1")).rows[0];
    } else {
      type=(await client.query('SELECT id,name FROM entry_types WHERE id=$1 AND active=TRUE',[Number(body.entryTypeId) || 0])).rows[0];
    }
    if(!type) throw Object.assign(new Error('Выберите активный тип записи. Для аварии добавьте тип «Авария» на технической странице.'),{status:400});
    const isAccident=type.name.trim().toLowerCase()==='авария';
    if(body.isFullService && isAccident)
      throw Object.assign(new Error('Полное ТО можно отметить только в записи обслуживания'),{status:400});
    if(body.entryKind==='service' && isAccident)
      throw Object.assign(new Error('Для аварии используйте вкладку «Новая авария»'),{status:400});
    let mapSection=body.accidentMapSection?RailMap.normalizeSection(body.accidentMapSection):null;
    if(body.accidentMapSection && !mapSection)
      throw Object.assign(new Error('Выберите секцию карты 1, 2 или 3'),{status:400});
    const turnout=body.turnoutId ? RailLayout.turnout(body.turnoutId) : null;
    const vectorBlock=body.blockId ? RailLayout.block(body.blockId) : null;
    if(body.turnoutId && !turnout)
      throw Object.assign(new Error('Выберите именованную стрелку на схеме.'),{status:400});
    if(body.blockId && !vectorBlock)
      throw Object.assign(new Error('Выберите блок на схеме.'),{status:400});
    if(!isAccident && (turnout || vectorBlock))
      throw Object.assign(new Error('Блок и стрелка относятся к записи аварии.'),{status:400});
    mapSection=mapSection || turnout?.section || vectorBlock?.section || null;
    if((turnout && turnout.section!==mapSection) || (vectorBlock && vectorBlock.section!==mapSection))
      throw Object.assign(new Error('Блок и стрелка должны находиться в выбранной секции.'),{status:400});
    if(vectorBlock) body.block=vectorBlock.name;
    else if(body.entryKind==='accident' && String(body.block || '').trim()){
      const choices=mapSection?(RailMap.blocks[mapSection]||[]).filter(b=>RailMap.blockKey(b.name)===RailMap.blockKey(body.block)):[];
      const selected=choices.find(b=>body.accidentMapX!=null && body.accidentMapY!=null &&
        Math.abs(Number(body.accidentMapX)-b.x-b.w/2)<.06 && Math.abs(Number(body.accidentMapY)-b.y-b.h/2)<.06);
      if(!selected)throw Object.assign(new Error('Блок должен быть выбран на карте указанной секции. Выберите его ещё раз.'),{status:400});
      body.block=selected.name;
    }
    if(!isAccident && (body.accidentMapX!=null || body.accidentMapY!=null || mapSection))
      throw Object.assign(new Error('Координаты карты относятся только к аварии'),{status:400});
    if(isAccident && mapSection && body.accidentMapX!=null && body.accidentMapY!=null){
      const dim=RailMap.dimensions[mapSection],x=Number(body.accidentMapX),y=Number(body.accidentMapY);
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>dim.w||y>dim.h)
        throw Object.assign(new Error('Координаты выходят за пределы выбранной секции'),{status:400});
    }
    const locomotiveId = await ensureLocomotive(client, body);
    if (!locomotiveId) throw new Error('Не удалось определить локомотив');
    const inserted = await client.query(
      `INSERT INTO maintenance_records(
        performed_at, employee_id, locomotive_id, entry_type_id, status_id, reason_category_id, accident_type_id,
        reason, actions_text, block, downtime, comment, accident_map_x, accident_map_y, is_full_service, accident_section, rail_turnout_id, source_sheet
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'web') RETURNING id`,
      [
        body.performedAt,
        body.employeeId ? Number(body.employeeId) : null,
        locomotiveId,
        type.id,
        body.statusId ? Number(body.statusId) : null,
        body.reasonCategoryId ? Number(body.reasonCategoryId) : null,
        body.accidentTypeId ? Number(body.accidentTypeId) : null,
        body.reason || '',
        body.actionsText || '',
        body.block || '',
        body.downtime || '',
        body.comment || '',
        body.accidentMapX === null || body.accidentMapX === undefined || body.accidentMapX === '' ? null : Number(body.accidentMapX),
        body.accidentMapY === null || body.accidentMapY === undefined || body.accidentMapY === '' ? null : Number(body.accidentMapY),
        body.isFullService === true,
        isAccident ? mapSection : null,
        turnout?.id || null,
      ]
    );
    const recordId = inserted.rows[0].id;
    for (const actionId of actionIds) {
      await client.query(
        'INSERT INTO record_actions(record_id, action_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [recordId, actionId]
      );
    }
    for (const p of parts) {
      const partId = await ensurePart(client, p);
      if (!partId) continue;
      await client.query(
        'INSERT INTO record_parts(record_id, part_id, qty, comment) VALUES($1,$2,$3,$4)',
        [recordId, partId, Number(p.qty), p.comment || '']
      );
      await client.query(
        'UPDATE parts SET balance = balance - $1 WHERE id = $2 AND balance IS NOT NULL',
        [Number(p.qty), partId]
      );
    }
    if (body.statusId) {
      const st = await client.query('SELECT name FROM statuses WHERE id = $1', [Number(body.statusId)]);
      const currentStatus = mapRecordStatusToLocoStatus(st.rows[0]?.name);
      if (currentStatus) {
        await client.query('UPDATE locomotives SET current_status = $1 WHERE id = $2', [currentStatus, locomotiveId]);
      }
    }
    await client.query('COMMIT');
    res.status(201).json({ id: recordId });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

app.delete('/api/records/:id', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Не выбрана запись' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rec = await client.query('SELECT id FROM maintenance_records WHERE id = $1 FOR UPDATE', [id]);
    if (!rec.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Запись не найдена' });
    }

    const parts = await client.query('SELECT part_id, qty FROM record_parts WHERE record_id = $1', [id]);
    for (const p of parts.rows) {
      await client.query(
        'UPDATE parts SET balance = balance + $1 WHERE id = $2 AND balance IS NOT NULL',
        [Number(p.qty), p.part_id]
      );
    }

    await client.query('DELETE FROM maintenance_records WHERE id = $1', [id]);
    await client.query('COMMIT');
    res.json({ ok: true, id });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));



async function partUsageDetails(query, limit = 200) {
  const { whereSql, params } = statsFilters(query);
  const limitValue = Math.max(1, Math.min(Number(limit) || 200, 10000));
  const limitParam = params.length + 1;
  const result = await pool.query(`
    SELECT
      p.id,
      p.article,
      p.name,
      p.unit,
      COALESCE(sum(rp.qty),0)::float AS used_qty,
      count(DISTINCT rp.record_id)::int AS records_count,
      count(DISTINCT r.locomotive_id)::int AS locos_count,
      max(r.performed_at) AS last_used_at,
      p.balance,
      p.min_balance,
      string_agg(DISTINCT concat_ws(' ', l.number, NULLIF(l.model, '')), ', ') AS locomotives
    FROM record_parts rp
    JOIN parts p ON p.id = rp.part_id
    JOIN maintenance_records r ON r.id = rp.record_id
    LEFT JOIN locomotives l ON l.id = r.locomotive_id
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    LEFT JOIN statuses st ON st.id = r.status_id
    ${whereSql}
    GROUP BY p.id, p.article, p.name, p.unit, p.balance, p.min_balance
    ORDER BY sum(rp.qty) DESC NULLS LAST, p.article
    LIMIT $${limitParam}
  `, [...params, limitValue]);
  return result.rows;
}

async function partUsageSummary(query) {
  const { whereSql, params } = statsFilters(query);
  const summary = await pool.query(`
    SELECT
      COALESCE(sum(rp.qty),0)::float AS total_used_qty,
      count(DISTINCT rp.part_id)::int AS part_positions,
      count(DISTINCT rp.record_id)::int AS records_with_parts
    FROM record_parts rp
    JOIN maintenance_records r ON r.id = rp.record_id
    LEFT JOIN locomotives l ON l.id = r.locomotive_id
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    LEFT JOIN statuses st ON st.id = r.status_id
    ${whereSql}
  `, params);
  const lowStock = await pool.query(`
    SELECT count(*)::int AS low_stock_count
    FROM parts
    WHERE active = TRUE
      AND balance IS NOT NULL
      AND min_balance IS NOT NULL
      AND balance <= min_balance
  `);
  return {
    ...summary.rows[0],
    low_stock_count: lowStock.rows[0]?.low_stock_count || 0,
  };
}

app.get('/api/stats', asyncRoute(async (req, res) => {
  const { whereSql, params } = statsFilters(req.query);

  const railStats=await getRailStats(pool,req.query);
  const totals={rows:[railStats.totals]};

  const problemLocos = await pool.query(`
    SELECT l.id, l.number, l.model, l.section, count(*)::int AS records_count, max(r.performed_at) AS last_date
    FROM maintenance_records r
    JOIN locomotives l ON l.id = r.locomotive_id
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    LEFT JOIN statuses st ON st.id = r.status_id
    ${whereSql}
    GROUP BY l.id, l.number, l.model, l.section
    ORDER BY count(*) DESC, max(r.performed_at) DESC
    LIMIT 15
  `, params);

  const reasons = await pool.query(`
    SELECT COALESCE(at.name, NULLIF(trim(r.reason), ''), COALESCE(rc.name, 'Не указано')) AS name, count(*)::int AS records_count
    FROM maintenance_records r
    LEFT JOIN locomotives l ON l.id = r.locomotive_id
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    LEFT JOIN statuses st ON st.id = r.status_id
    LEFT JOIN reason_categories rc ON rc.id = r.reason_category_id
    LEFT JOIN accident_types at ON at.id = r.accident_type_id
    ${whereSql}
    GROUP BY COALESCE(at.name, NULLIF(trim(r.reason), ''), COALESCE(rc.name, 'Не указано'))
    ORDER BY count(*) DESC
    LIMIT 15
  `, params);

  const partUsage = { rows: await partUsageDetails(req.query, 20) };
  const partUsageDetailed = await partUsageDetails(req.query, 200);
  const partUsageSummaryData = await partUsageSummary(req.query);

  const employees = await pool.query(`
    SELECT e.id, e.full_name, count(*)::int AS records_count,
           count(*) FILTER (WHERE ${accidentSQL()})::int AS accidents_count,
           max(r.performed_at) AS last_date
    FROM maintenance_records r
    JOIN employees e ON e.id = r.employee_id
    LEFT JOIN locomotives l ON l.id = r.locomotive_id
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    LEFT JOIN statuses st ON st.id = r.status_id
    ${whereSql}
    GROUP BY e.id, e.full_name
    ORDER BY count(*) DESC
    LIMIT 15
  `, params);

  const overdueFilter = sectionFilterOnly(req.query);
  const overdue = await pool.query(`
    SELECT l.id, l.number, l.model, l.section, max(r.performed_at) AS last_service,
           CASE WHEN max(r.performed_at) IS NULL THEN NULL ELSE (CURRENT_DATE - max(r.performed_at))::int END AS days_after_service
    FROM locomotives l
    LEFT JOIN maintenance_records r ON r.locomotive_id = l.id
      AND r.entry_type_id IN (SELECT id FROM entry_types WHERE name IN ('ТО локомотива','Ремонт','Плановая чистка','Проверка после аварии'))
    ${overdueFilter.whereSql}
    GROUP BY l.id, l.number, l.model, l.section
    ORDER BY max(r.performed_at) ASC NULLS FIRST
    LIMIT 20
  `, overdueFilter.params);

  const blocks={rows:railStats.blocks};
  const blocksBySection={rows:railStats.blocksBySection};
  const mapBlocksBySection={rows:railStats.mapBlocksBySection};

  const statusWhere = [];
  const statusParams = [];
  if (req.query.section) { statusParams.push(req.query.section); statusWhere.push(`section = $${statusParams.length}`); }
  const statuses = await pool.query(`
    SELECT COALESCE(NULLIF(trim(current_status), ''), 'Не указано') AS name, count(*)::int AS records_count
    FROM locomotives lcur
    ${statusWhere.length ? 'WHERE lcur.active = TRUE AND ' + statusWhere.map(x => x.replace(/\bsection\b/g, 'lcur.section')).join(' AND ') : 'WHERE lcur.active = TRUE'}
      AND EXISTS (SELECT 1 FROM statuses sd WHERE sd.active = TRUE AND lower(sd.name) = lower(lcur.current_status))
    GROUP BY COALESCE(NULLIF(trim(current_status), ''), 'Не указано')
    ORDER BY count(*) DESC
    LIMIT 15
  `, statusParams);

  const fleetCurrent = await pool.query(`
    SELECT
      count(*) FILTER (WHERE current_status IN ('На макете','Поставлен обратно'))::int AS on_layout,
      count(*) FILTER (WHERE current_status = 'В запасе')::int AS reserve,
      count(*) FILTER (WHERE current_status IN ('На ремонте','В ремонте','На ТО','Ремонт','Требует проверки','Ожидает запчасти','Снят с линии','Передан в ремонт','Вышел из строя'))::int AS maintenance
    FROM locomotives
    WHERE active = TRUE
  `);

  res.json({
    totals: totals.rows[0],
    fleetCurrent: fleetCurrent.rows[0],
    problemLocos: problemLocos.rows,
    reasons: reasons.rows,
    partUsage: partUsage.rows,
    partUsageDetailed,
    partUsageSummary: partUsageSummaryData,
    employees: employees.rows,
    overdue: overdue.rows,
    blocks: blocks.rows,
    blocksBySection: blocksBySection.rows,
    mapBlocksBySection: mapBlocksBySection.rows,
    mapPoints: railStats.mapPoints,
    mapTurnouts: railStats.mapTurnouts,
    statuses: statuses.rows,
  });
}));


app.get('/api/parts-usage.xls', asyncRoute(async (req, res) => {
  const rows = await partUsageDetails(req.query, 10000);
  const summary = await partUsageSummary(req.query);
  const periodText = [req.query.dateFrom || '', req.query.dateTo || ''].filter(Boolean).join(' - ') || 'весь период';
  const sectionText = req.query.section || 'все секции';
  const typeText = req.query.entryTypeId ? `тип ID ${req.query.entryTypeId}` : 'все типы';
  const tableRows = rows.map(r => `
    <tr>
      <td>${htmlCell(r.article)}</td>
      <td>${htmlCell(r.name || 'без названия')}</td>
      <td>${htmlCell(r.used_qty)}</td>
      <td>${htmlCell(r.unit || 'шт')}</td>
      <td>${htmlCell(r.records_count)}</td>
      <td>${htmlCell(r.locos_count)}</td>
      <td>${htmlCell(fmtDate(r.last_used_at))}</td>
      <td>${htmlCell(r.balance == null ? '' : r.balance)}</td>
      <td>${htmlCell(r.min_balance == null ? '' : r.min_balance)}</td>
      <td>${htmlCell(r.locomotives || '')}</td>
    </tr>
  `).join('');
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  body{font-family:Arial,sans-serif} table{border-collapse:collapse} th,td{border:1px solid #999;padding:6px} th{background:#e8eef7;font-weight:bold}.num{text-align:right}
</style></head><body>
  <h2>Статистика использованных запчастей</h2>
  <p><b>Период:</b> ${htmlCell(periodText)}<br><b>Секция:</b> ${htmlCell(sectionText)}<br><b>Тип записей:</b> ${htmlCell(typeText)}</p>
  <table>
    <tr><th>Позиций запчастей</th><th>Всего израсходовано</th><th>Записей с запчастями</th><th>Позиций ниже минимума</th></tr>
    <tr><td>${htmlCell(summary.part_positions)}</td><td>${htmlCell(summary.total_used_qty)}</td><td>${htmlCell(summary.records_with_parts)}</td><td>${htmlCell(summary.low_stock_count)}</td></tr>
  </table>
  <br>
  <table>
    <tr><th>Артикул</th><th>Название</th><th>Израсходовано</th><th>Ед.</th><th>Записей</th><th>Поездов</th><th>Последнее использование</th><th>Остаток</th><th>Минимум</th><th>Где использовалась</th></tr>
    ${tableRows || '<tr><td colspan="10">Нет данных</td></tr>'}
  </table>
</body></html>`;
  res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="loco-parts-usage.xls"');
  res.send('\ufeff' + html);
}));

app.get('/api/export.csv', asyncRoute(async (req, res) => {
  const rows = await recordsQuery(req.query, true);
  const header = ['Дата','Сотрудник','Тип','Статус','Номер состава','Модель','Секция','Категория','Типовая авария','Причина','Что сделано','Запчасти','Блок','Координата X','Координата Y','Простой','Комментарий'];
  const lines = [header.map(csvCell).join(';')];
  for (const r of rows) {
    const parts = (r.parts || []).map(p => `${p.article}${p.name ? ' ' + p.name : ''} - ${p.qty} ${p.unit || 'шт'}`).join(', ');
    lines.push([
      r.performed_at, r.employee, r.entry_type, r.status, r.loco_number, r.model, r.section,
      r.reason_category, r.accident_type, r.reason, r.actions_text, parts, r.block, r.accident_map_x, r.accident_map_y, r.downtime, r.comment,
    ].map(csvCell).join(';'));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="loco-maintenance-export.csv"');
  res.send('\ufeff' + lines.join('\n'));
}));


app.get('/api/locomotives/:id/summary', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Не выбран поезд' });

  const locoResult = await pool.query('SELECT id, number, model, section, comment, current_status, active FROM locomotives WHERE id = $1', [id]);
  if (!locoResult.rows[0]) return res.status(404).json({ error: 'Поезд не найден' });

  const summary = await pool.query(`
    SELECT
      count(*)::int AS total_records,
      count(*) FILTER (WHERE ${accidentSQL()})::int AS accidents,
      count(*) FILTER (WHERE NOT ${accidentSQL()})::int AS services,
      max(r.performed_at) AS last_record,
      max(r.performed_at) FILTER (WHERE ${accidentSQL()}) AS last_accident,
      max(r.performed_at) FILTER (WHERE NOT ${accidentSQL()}) AS last_service,
      max(r.performed_at) FILTER (WHERE r.is_full_service AND NOT ${accidentSQL()}) AS last_full_service
    FROM maintenance_records r
    LEFT JOIN entry_types et ON et.id = r.entry_type_id
    WHERE r.locomotive_id = $1
  `, [id]);

  const history = await recordsQuery({ locomotiveId: id, limit: 150 });

  const partUsage = await pool.query(`
    SELECT p.article, p.name, p.unit, COALESCE(sum(rp.qty),0)::float AS used_qty, count(DISTINCT rp.record_id)::int AS records_count
    FROM record_parts rp
    JOIN parts p ON p.id = rp.part_id
    JOIN maintenance_records r ON r.id = rp.record_id
    WHERE r.locomotive_id = $1
    GROUP BY p.article, p.name, p.unit
    ORDER BY sum(rp.qty) DESC NULLS LAST
    LIMIT 20
  `, [id]);

  const comments = await pool.query(`
    SELECT c.id, c.comment, c.created_at
    FROM locomotive_comments c
    WHERE c.locomotive_id = $1
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 100
  `, [id]);

  res.json({
    locomotive: locoResult.rows[0],
    summary: summary.rows[0],
    history,
    partUsage: partUsage.rows,
    comments: comments.rows,
  });
}));


app.patch('/api/locomotives/:id/status', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const currentStatus = String(req.body?.currentStatus || '').trim();
  if (!id) return res.status(400).json({ error: 'Не выбран поезд' });
  if (!currentStatus) return res.status(400).json({ error: 'Не указан статус' });
  const result = await pool.query(
    'UPDATE locomotives SET current_status = $1 WHERE id = $2 RETURNING id, number, model, section, current_status',
    [currentStatus, id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Поезд не найден' });
  res.json(result.rows[0]);
}));
app.post('/api/locomotives/:id/comments', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const body = req.body || {};
  const comment = String(body.comment || '').trim();
  if (!id) return res.status(400).json({ error: 'Не выбран поезд' });
  if (!comment) return res.status(400).json({ error: 'Комментарий пустой' });
  const result = await pool.query(
    `INSERT INTO locomotive_comments(locomotive_id, employee_id, comment)
     VALUES($1, NULL, $2)
     RETURNING id, comment, created_at`,
    [id, comment]
  );
  res.status(201).json(result.rows[0]);
}));

app.delete('/api/locomotives/:id/comments/:commentId', asyncRoute(async (req, res) => {
  const locomotiveId = Number(req.params.id);
  const commentId = Number(req.params.commentId);
  if (!locomotiveId || !commentId) return res.status(400).json({ error: 'Не выбран комментарий' });
  const result = await pool.query(
    'DELETE FROM locomotive_comments WHERE id = $1 AND locomotive_id = $2 RETURNING id',
    [commentId, locomotiveId]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Комментарий не найден' });
  res.json({ ok: true, id: commentId });
}));


function parseCarInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return { number: '', model: '', section: '' };
  const parts = text.split(/\s+[—-]\s+/).map(x => x.trim()).filter(Boolean);
  return {
    number: parts[0] || text,
    model: '',
    section: '',
  };
}

async function ensureCar(client, body) {
  if (body.carId) return Number(body.carId);
  const parsed = parseCarInput(body.carText || body.car || body.vehicleText);
  if (!parsed.number) return null;
  const existing = await client.query(
    `SELECT id FROM cars
     WHERE lower(number) = lower($1)
     LIMIT 1`,
    [parsed.number]
  );
  if (existing.rows[0]) return existing.rows[0].id;
  const result = await client.query(
    `INSERT INTO cars(number, model, section, current_status, active)
     VALUES($1, $2, $3, 'На макете', TRUE)
     ON CONFLICT(number) DO UPDATE SET active = TRUE
     RETURNING id`,
    [parsed.number, parsed.model, parsed.section]
  );
  return result.rows[0].id;
}

async function carsDictionaries(client = pool) {
  const [employees, cars, parts, statuses, actions, accidentTypes, reasonCategories, entryTypes] = await Promise.all([
    client.query('SELECT id, full_name, role, active FROM employees ORDER BY active DESC, full_name'),
    client.query('SELECT id, number, model, section, comment, current_status, photo_path, active FROM cars ORDER BY active DESC, number'),
    client.query('SELECT id, article, name, unit, balance, min_balance, active FROM car_parts ORDER BY active DESC, article'),
    client.query('SELECT id, name, active FROM car_statuses ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM car_actions ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM car_accident_types ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM car_reason_categories ORDER BY active DESC, name'),
    client.query('SELECT id, name, active FROM car_entry_types ORDER BY active DESC, name'),
  ]);
  return {
    employees: employees.rows,
    cars: cars.rows,
    parts: parts.rows,
    statuses: statuses.rows,
    actions: actions.rows,
    accidentTypes: accidentTypes.rows,
    reasonCategories: reasonCategories.rows,
    entryTypes: entryTypes.rows,
  };
}

async function loadCarRecordDetails(recordIds) {
  if (!recordIds.length) return { partsByRecord: {} };
  const parts = await pool.query(
    `SELECT rp.record_id, rp.qty, rp.comment, p.id AS part_id, p.article, p.name, p.unit
     FROM car_record_parts rp
     JOIN car_parts p ON p.id = rp.part_id
     WHERE rp.record_id = ANY($1::int[])
     ORDER BY p.article`,
    [recordIds]
  );
  const partsByRecord = {};
  for (const p of parts.rows) (partsByRecord[p.record_id] ||= []).push(p);
  return { partsByRecord };
}

async function carRecordsQuery(query, forExport = false) {
  const where = [];
  const params = [];
  const add = (value) => { params.push(value); return `$${params.length}`; };
  if (query.dateFrom) where.push(`r.performed_at >= ${add(query.dateFrom)}::date`);
  if (query.dateTo) where.push(`r.performed_at <= ${add(query.dateTo)}::date`);
  if (query.carId) where.push(`r.car_id = ${add(Number(query.carId))}`);
  if (query.employeeId) where.push(`r.employee_id = ${add(Number(query.employeeId))}`);
  if (query.entryType) where.push(`r.entry_type = ${add(query.entryType)}`);
  if (query.status) where.push(`r.status = ${add(query.status)}`);
  if (query.section) where.push(`r.section ILIKE ${add('%' + query.section + '%')}`);
  if (query.q) {
    const q = `%${query.q}%`;
    where.push(`(
      r.reason ILIKE ${add(q)} OR r.actions_text ILIKE ${add(q)} OR r.comment ILIKE ${add(q)} OR r.place ILIKE ${add(q)} OR r.issue_type ILIKE ${add(q)} OR
      c.number ILIKE ${add(q)} OR c.model ILIKE ${add(q)} OR c.section ILIKE ${add(q)} OR r.section ILIKE ${add(q)} OR
      EXISTS (SELECT 1 FROM car_record_parts rp JOIN car_parts p ON p.id = rp.part_id WHERE rp.record_id = r.id AND (p.article ILIKE ${add(q)} OR p.name ILIKE ${add(q)}))
    )`);
  }
  const limit = forExport ? 50000 : Math.min(Number(query.limit || 300), 1000);
  params.push(limit);
  const sql = `
    SELECT
      r.id, r.performed_at, r.entry_type, r.status, r.issue_type, r.reason, r.actions_text, r.place, r.downtime, r.comment,
      r.section, r.accident_map_x::float AS accident_map_x, r.accident_map_y::float AS accident_map_y, r.source_sheet, r.created_at, r.updated_at,
      e.id AS employee_id, e.full_name AS employee,
      c.id AS car_id, c.number AS car_number, c.model, c.section AS car_default_section, c.current_status
    FROM car_records r
    LEFT JOIN employees e ON e.id = r.employee_id
    LEFT JOIN cars c ON c.id = r.car_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY r.performed_at DESC, r.id DESC
    LIMIT $${params.length}
  `;
  const result = await pool.query(sql, params);
  const ids = result.rows.map(r => r.id);
  const details = await loadCarRecordDetails(ids);
  return result.rows.map(r => ({ ...r, parts: details.partsByRecord[r.id] || [] }));
}

function carStatsFilters(query) {
  const where = [];
  const params = [];
  const add = (value) => { params.push(value); return `$${params.length}`; };
  if (query.dateFrom) where.push(`r.performed_at >= ${add(query.dateFrom)}::date`);
  if (query.dateTo) where.push(`r.performed_at <= ${add(query.dateTo)}::date`);
  if (query.section) where.push(`r.section ILIKE ${add('%' + query.section + '%')}`);
  if (query.entryType) where.push(`r.entry_type = ${add(query.entryType)}`);
  return { whereSql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function carPartUsageDetails(query, limit = 200) {
  const { whereSql, params } = carStatsFilters(query);
  const limitValue = Math.max(1, Math.min(Number(limit) || 200, 10000));
  const limitParam = params.length + 1;
  const result = await pool.query(`
    SELECT
      p.id, p.article, p.name, p.unit,
      COALESCE(sum(rp.qty),0)::float AS used_qty,
      count(DISTINCT rp.record_id)::int AS records_count,
      count(DISTINCT r.car_id)::int AS cars_count,
      max(r.performed_at) AS last_used_at,
      p.balance, p.min_balance,
      string_agg(DISTINCT concat_ws(' — ', c.number, NULLIF(r.section, '')), ', ') AS cars
    FROM car_record_parts rp
    JOIN car_parts p ON p.id = rp.part_id
    JOIN car_records r ON r.id = rp.record_id
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql}
    GROUP BY p.id, p.article, p.name, p.unit, p.balance, p.min_balance
    ORDER BY sum(rp.qty) DESC NULLS LAST, p.article
    LIMIT $${limitParam}
  `, [...params, limitValue]);
  return result.rows;
}

async function carPartUsageSummary(query) {
  const { whereSql, params } = carStatsFilters(query);
  const summary = await pool.query(`
    SELECT
      COALESCE(sum(rp.qty),0)::float AS total_used_qty,
      count(DISTINCT rp.part_id)::int AS part_positions,
      count(DISTINCT rp.record_id)::int AS records_with_parts
    FROM car_record_parts rp
    JOIN car_records r ON r.id = rp.record_id
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql}
  `, params);
  const lowStock = await pool.query(`
    SELECT count(*)::int AS low_stock_count
    FROM car_parts
    WHERE active = TRUE
      AND balance IS NOT NULL
      AND min_balance IS NOT NULL
      AND balance <= min_balance
  `);
  return { ...summary.rows[0], low_stock_count: lowStock.rows[0]?.low_stock_count || 0 };
}

app.get('/api/cars/bootstrap', asyncRoute(async (req, res) => {
  const dict = await carsDictionaries();
  const totals = await pool.query(`
    SELECT
      (SELECT count(*) FROM car_records) AS records,
      (SELECT count(*) FROM cars WHERE active) AS cars,
      (SELECT count(*) FROM car_parts WHERE active) AS parts
  `);
  res.json({ ...dict, totals: totals.rows[0] });
}));

app.get('/api/cars/records', asyncRoute(async (req, res) => {
  const rows = await carRecordsQuery(req.query);
  res.json(rows);
}));

app.post('/api/cars/records', asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (!body.performedAt) return res.status(400).json({ error: 'Не указана дата' });
  if (!body.carId && !String(body.carText || '').trim()) return res.status(400).json({ error: 'Не указан автомобиль' });

  const parts = Array.isArray(body.parts)
    ? body.parts.filter(p => (p.partId || p.article || p.partText || p.text) && Number(p.qty) > 0)
    : [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const carId = await ensureCar(client, body);
    if (!carId) throw new Error('Не удалось определить автомобиль');
    const inserted = await client.query(
      `INSERT INTO car_records(
        performed_at, employee_id, car_id, section, entry_type, status, issue_type,
        reason, actions_text, place, downtime, comment, accident_map_x, accident_map_y, source_sheet
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'web') RETURNING id`,
      [
        body.performedAt,
        body.employeeId ? Number(body.employeeId) : null,
        carId,
        String(body.section || '').trim(),
        body.entryType || 'ТО автомобиля',
        body.status || '',
        body.issueType || '',
        body.reason || '',
        body.actionsText || '',
        body.place || '',
        body.downtime || '',
        body.comment || '',
        body.accidentMapX == null || body.accidentMapX === '' ? null : Number(body.accidentMapX),
        body.accidentMapY == null || body.accidentMapY === '' ? null : Number(body.accidentMapY),
      ]
    );
    const recordId = inserted.rows[0].id;
    for (const p of parts) {
      const partId = await ensureCarPart(client, p);
      if (!partId) continue;
      await client.query(
        'INSERT INTO car_record_parts(record_id, part_id, qty, comment) VALUES($1,$2,$3,$4)',
        [recordId, partId, Number(p.qty), p.comment || '']
      );
      await client.query('UPDATE car_parts SET balance = balance - $1 WHERE id = $2 AND balance IS NOT NULL', [Number(p.qty), partId]);
    }
    const currentStatus = mapRecordStatusToLocoStatus(body.status || '');
    if (currentStatus) await client.query('UPDATE cars SET current_status = $1 WHERE id = $2', [currentStatus, carId]);
    await client.query('COMMIT');
    res.status(201).json({ id: recordId });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

app.delete('/api/cars/records/:id', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Не выбрана запись' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rec = await client.query('SELECT id FROM car_records WHERE id = $1 FOR UPDATE', [id]);
    if (!rec.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Запись не найдена' });
    }
    const parts = await client.query('SELECT part_id, qty FROM car_record_parts WHERE record_id = $1', [id]);
    for (const p of parts.rows) {
      await client.query('UPDATE car_parts SET balance = balance + $1 WHERE id = $2 AND balance IS NOT NULL', [Number(p.qty), p.part_id]);
    }
    await client.query('DELETE FROM car_records WHERE id = $1', [id]);
    await client.query('COMMIT');
    res.json({ ok: true, id });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

app.get('/api/cars/stats', asyncRoute(async (req, res) => {
  const { whereSql, params } = carStatsFilters(req.query);
  const totals = await pool.query(`
    SELECT
      count(*)::int AS total_records,
      count(*) FILTER (WHERE r.entry_type <> 'Авария автомобиля')::int AS services,
      count(*) FILTER (WHERE r.entry_type = 'Авария автомобиля')::int AS accidents,
      count(*) FILTER (WHERE r.status IN ('На ремонте','Требует проверки','Снят с линии','Вышел из строя','Передан в ремонт','Ожидает запчасти'))::int AS attention
    FROM car_records r
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql}
  `, params);
  const problemCars = await pool.query(`
    SELECT c.id, c.number, c.model, string_agg(DISTINCT NULLIF(r.section, ''), ', ') AS section, count(*)::int AS records_count, max(r.performed_at) AS last_date
    FROM car_records r
    JOIN cars c ON c.id = r.car_id
    ${whereSql}
    GROUP BY c.id, c.number, c.model
    ORDER BY count(*) DESC, max(r.performed_at) DESC
    LIMIT 15
  `, params);
  const reasons = await pool.query(`
    SELECT COALESCE(NULLIF(trim(r.issue_type), ''), NULLIF(trim(r.reason), ''), 'Не указано') AS name, count(*)::int AS records_count
    FROM car_records r
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql}
    GROUP BY COALESCE(NULLIF(trim(r.issue_type), ''), NULLIF(trim(r.reason), ''), 'Не указано')
    ORDER BY count(*) DESC
    LIMIT 15
  `, params);
  const employees = await pool.query(`
    SELECT e.id, e.full_name, count(*)::int AS records_count,
           count(*) FILTER (WHERE r.entry_type = 'Авария автомобиля')::int AS accidents_count,
           max(r.performed_at) AS last_date
    FROM car_records r
    JOIN employees e ON e.id = r.employee_id
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql}
    GROUP BY e.id, e.full_name
    ORDER BY count(*) DESC
    LIMIT 15
  `, params);
  const statusWhere = ['c.active = TRUE'];
  const statusParams = [];
  if (req.query.section) {
    statusParams.push('%' + req.query.section + '%');
    statusWhere.push(`EXISTS (SELECT 1 FROM car_records rr WHERE rr.car_id = c.id AND rr.section ILIKE $${statusParams.length})`);
  }
  const statuses = await pool.query(`
    SELECT COALESCE(NULLIF(trim(c.current_status), ''), 'Не указано') AS name, count(*)::int AS records_count
    FROM cars c
    WHERE ${statusWhere.join(' AND ')}
    GROUP BY COALESCE(NULLIF(trim(c.current_status), ''), 'Не указано')
    ORDER BY count(*) DESC
    LIMIT 15
  `, statusParams);
  const places = await pool.query(`
    SELECT place AS name, count(*)::int AS records_count
    FROM car_records r
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql ? whereSql + " AND r.place IS NOT NULL AND trim(r.place) <> ''" : "WHERE r.place IS NOT NULL AND trim(r.place) <> ''"}
    GROUP BY place
    ORDER BY count(*) DESC
    LIMIT 15
  `, params);
  const partUsageDetailed = await carPartUsageDetails(req.query, 200);
  const partUsageSummaryData = await carPartUsageSummary(req.query);
  const fleetCurrent = await pool.query(`
    SELECT
      count(*) FILTER (WHERE current_status IN ('На макете','Поставлен обратно'))::int AS on_layout,
      count(*) FILTER (WHERE current_status = 'В запасе')::int AS reserve,
      count(*) FILTER (WHERE current_status IN ('На ремонте','В ремонте','На ТО','Ремонт','Требует проверки','Ожидает запчасти','Снят с линии','Передан в ремонт','Вышел из строя'))::int AS maintenance
    FROM cars
    WHERE active = TRUE
  `);
  res.json({
    totals: totals.rows[0],
    fleetCurrent: fleetCurrent.rows[0],
    problemCars: problemCars.rows,
    reasons: reasons.rows,
    employees: employees.rows,
    statuses: statuses.rows,
    places: places.rows,
    partUsageDetailed,
    partUsageSummary: partUsageSummaryData,
  });
}));


app.get('/api/cars/accident-map', asyncRoute(async (req, res) => {
  const effectiveQuery = { ...req.query };
  if (!effectiveQuery.entryType) effectiveQuery.entryType = 'Авария автомобиля';
  const { whereSql, params } = carStatsFilters(effectiveQuery);
  const extra = [
    "r.entry_type = 'Авария автомобиля'",
    'r.accident_map_x IS NOT NULL',
    'r.accident_map_y IS NOT NULL'
  ];
  const extraSql = (whereSql ? ' AND ' : 'WHERE ') + extra.join(' AND ');
  const result = await pool.query(`
    SELECT
      r.id,
      r.performed_at,
      r.section,
      r.status,
      r.issue_type,
      r.reason,
      r.place,
      r.accident_map_x::float AS accident_map_x,
      r.accident_map_y::float AS accident_map_y,
      c.number AS car_number
    FROM car_records r
    LEFT JOIN cars c ON c.id = r.car_id
    ${whereSql} ${extraSql}
    ORDER BY r.performed_at DESC, r.id DESC
    LIMIT 1000
  `, params);
  res.json(result.rows);
}));

app.get('/api/cars-parts-usage.xls', asyncRoute(async (req, res) => {
  const rows = await carPartUsageDetails(req.query, 10000);
  const summary = await carPartUsageSummary(req.query);
  const periodText = [req.query.dateFrom || '', req.query.dateTo || ''].filter(Boolean).join(' - ') || 'весь период';
  const sectionText = req.query.section || 'все маршруты';
  const typeText = req.query.entryType || 'все типы';
  const tableRows = rows.map(r => `
    <tr>
      <td>${htmlCell(r.article)}</td>
      <td>${htmlCell(r.name || 'без названия')}</td>
      <td>${htmlCell(r.used_qty)}</td>
      <td>${htmlCell(r.unit || 'шт')}</td>
      <td>${htmlCell(r.records_count)}</td>
      <td>${htmlCell(r.cars_count)}</td>
      <td>${htmlCell(fmtDate(r.last_used_at))}</td>
      <td>${htmlCell(r.balance == null ? '' : r.balance)}</td>
      <td>${htmlCell(r.min_balance == null ? '' : r.min_balance)}</td>
      <td>${htmlCell(r.cars || '')}</td>
    </tr>
  `).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:Arial,sans-serif} table{border-collapse:collapse} th,td{border:1px solid #999;padding:6px} th{background:#e8eef7;font-weight:bold}
  </style></head><body>
    <h2>Статистика использованных запчастей по автомобилям</h2>
    <p><b>Период:</b> ${htmlCell(periodText)}<br><b>Маршрут записи:</b> ${htmlCell(sectionText)}<br><b>Тип записей:</b> ${htmlCell(typeText)}</p>
    <table><tr><th>Позиций запчастей</th><th>Всего израсходовано</th><th>Записей с запчастями</th><th>Позиций ниже минимума</th></tr>
    <tr><td>${htmlCell(summary.part_positions)}</td><td>${htmlCell(summary.total_used_qty)}</td><td>${htmlCell(summary.records_with_parts)}</td><td>${htmlCell(summary.low_stock_count)}</td></tr></table><br>
    <table><tr><th>Артикул</th><th>Название</th><th>Израсходовано</th><th>Ед.</th><th>Записей</th><th>Автомобилей</th><th>Последнее использование</th><th>Остаток</th><th>Минимум</th><th>Где использовалась</th></tr>
    ${tableRows || '<tr><td colspan="10">Нет данных</td></tr>'}</table>
  </body></html>`;
  res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="car-parts-usage.xls"');
  res.send('\ufeff' + html);
}));

app.get('/api/cars/export.csv', asyncRoute(async (req, res) => {
  const rows = await carRecordsQuery(req.query, true);
  const header = ['Дата','Сотрудник','Тип','Статус','Номер автомобиля','Маршрут','Типовая проблема','Причина','Что сделано','Запчасти','Место','X карты','Y карты','Простой','Комментарий'];
  const lines = [header.map(csvCell).join(';')];
  for (const r of rows) {
    const parts = (r.parts || []).map(p => `${p.article}${p.name ? ' ' + p.name : ''} - ${p.qty} ${p.unit || 'шт'}`).join(', ');
    lines.push([r.performed_at, r.employee, r.entry_type, r.status, r.car_number, r.section, r.issue_type, r.reason, r.actions_text, parts, r.place, r.accident_map_x, r.accident_map_y, r.downtime, r.comment].map(csvCell).join(';'));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="car-maintenance-export.csv"');
  res.send('\ufeff' + lines.join('\n'));
}));

app.get('/api/cars/:id/summary', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Не выбран автомобиль' });
  const carResult = await pool.query('SELECT id, number, model, section, comment, current_status, photo_path, active FROM cars WHERE id = $1', [id]);
  if (!carResult.rows[0]) return res.status(404).json({ error: 'Автомобиль не найден' });
  const summary = await pool.query(`
    SELECT
      count(*)::int AS total_records,
      count(*) FILTER (WHERE entry_type = 'Авария автомобиля')::int AS accidents,
      count(*) FILTER (WHERE entry_type <> 'Авария автомобиля')::int AS services,
      max(performed_at) AS last_record,
      max(performed_at) FILTER (WHERE entry_type = 'Авария автомобиля') AS last_accident,
      max(performed_at) FILTER (WHERE entry_type <> 'Авария автомобиля') AS last_service
    FROM car_records
    WHERE car_id = $1
  `, [id]);
  const history = await carRecordsQuery({ carId: id, limit: 150 });
  const partUsage = await pool.query(`
    SELECT p.article, p.name, p.unit, COALESCE(sum(rp.qty),0)::float AS used_qty, count(DISTINCT rp.record_id)::int AS records_count
    FROM car_record_parts rp
    JOIN car_parts p ON p.id = rp.part_id
    JOIN car_records r ON r.id = rp.record_id
    WHERE r.car_id = $1
    GROUP BY p.article, p.name, p.unit
    ORDER BY sum(rp.qty) DESC NULLS LAST
    LIMIT 20
  `, [id]);
  const comments = await pool.query(`
    SELECT id, comment, created_at
    FROM car_comments
    WHERE car_id = $1
    ORDER BY created_at DESC, id DESC
    LIMIT 100
  `, [id]);
  res.json({ car: carResult.rows[0], summary: summary.rows[0], history, partUsage: partUsage.rows, comments: comments.rows });
}));

app.patch('/api/cars/:id/status', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const currentStatus = String(req.body?.currentStatus || '').trim();
  if (!id) return res.status(400).json({ error: 'Не выбран автомобиль' });
  if (!currentStatus) return res.status(400).json({ error: 'Не указан статус' });
  const result = await pool.query(
    'UPDATE cars SET current_status = $1 WHERE id = $2 RETURNING id, number, model, section, current_status',
    [currentStatus, id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Автомобиль не найден' });
  res.json(result.rows[0]);
}));

app.post('/api/cars/:id/comments', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const comment = String(req.body?.comment || '').trim();
  if (!id) return res.status(400).json({ error: 'Не выбран автомобиль' });
  if (!comment) return res.status(400).json({ error: 'Комментарий пустой' });
  const result = await pool.query(
    `INSERT INTO car_comments(car_id, comment) VALUES($1, $2) RETURNING id, comment, created_at`,
    [id, comment]
  );
  res.status(201).json(result.rows[0]);
}));



async function pendingPartWriteoff(scope) {
  const normalized = scope === 'car' ? 'car' : 'rail';
  const last = await pool.query(
    `SELECT max(written_off_at) AS last_writeoff_at FROM part_writeoffs WHERE scope = $1`,
    [normalized]
  );
  const lastAt = last.rows[0]?.last_writeoff_at || null;
  if (normalized === 'car') {
    const rows = await pool.query(`
      SELECT p.id, p.article, p.name, p.unit,
             COALESCE(sum(rp.qty),0)::float AS qty,
             count(DISTINCT rp.record_id)::int AS records_count,
             max(r.created_at) AS last_recorded_at
      FROM car_record_parts rp
      JOIN car_parts p ON p.id = rp.part_id
      JOIN car_records r ON r.id = rp.record_id
      WHERE r.created_at > COALESCE($1::timestamptz, '1970-01-01'::timestamptz)
        AND r.created_at <= now()
      GROUP BY p.id, p.article, p.name, p.unit
      ORDER BY p.article
    `, [lastAt]);
    return { scope: normalized, lastWriteoffAt: lastAt, now: new Date(), rows: rows.rows };
  }
  const rows = await pool.query(`
    SELECT p.id, p.article, p.name, p.unit,
           COALESCE(sum(rp.qty),0)::float AS qty,
           count(DISTINCT rp.record_id)::int AS records_count,
           max(r.created_at) AS last_recorded_at
    FROM record_parts rp
    JOIN parts p ON p.id = rp.part_id
    JOIN maintenance_records r ON r.id = rp.record_id
    WHERE r.created_at > COALESCE($1::timestamptz, '1970-01-01'::timestamptz)
      AND r.created_at <= now()
    GROUP BY p.id, p.article, p.name, p.unit
    ORDER BY p.article
  `, [lastAt]);
  return { scope: normalized, lastWriteoffAt: lastAt, now: new Date(), rows: rows.rows };
}

app.get('/api/parts-writeoff/pending', asyncRoute(async (req, res) => {
  res.json(await pendingPartWriteoff(req.query.scope));
}));

app.post('/api/parts-writeoff', asyncRoute(async (req, res) => {
  const scope = req.body?.scope === 'car' ? 'car' : 'rail';
  const raw = req.body?.writtenOffAt ? new Date(req.body.writtenOffAt) : new Date();
  if (Number.isNaN(raw.getTime())) return res.status(400).json({ error: 'Некорректная дата списания' });
  if (raw.getTime() > Date.now() + 60000) return res.status(400).json({ error: 'Дата списания не может быть в будущем' });
  const result = await pool.query(
    `INSERT INTO part_writeoffs(scope, written_off_at) VALUES($1,$2) RETURNING id, scope, written_off_at`,
    [scope, raw.toISOString()]
  );
  res.status(201).json(result.rows[0]);
}));

app.get('/api/planning/bootstrap', asyncRoute(async (req, res) => {
  const [employees, months, totals] = await Promise.all([
    pool.query("SELECT id, full_name, role, active FROM employees ORDER BY active DESC, full_name"),
    pool.query(`SELECT DISTINCT to_char(month, 'YYYY-MM') AS month FROM planning_tasks ORDER BY month DESC LIMIT 36`),
    pool.query(`SELECT count(*)::int AS tasks FROM planning_tasks WHERE active = TRUE`),
  ]);
  res.json({ employees: employees.rows, months: months.rows.map(r => r.month), totals: totals.rows[0] });
}));

function planningRole(value) {
  return ['worker','manager','admin'].includes(value) ? value : 'worker';
}
function normalizeHistoryDate(value, fallback) {
  const raw = String(value || '').trim();
  if(!raw) return fallback;
  if(UE.validDate(raw)) return raw;
  throw Object.assign(new Error('Некорректная дата'),{status:400});
}

function calculatePlanningUE(hours,rating,unplanned=false) {
  const ue=UE.calculate(hours,rating);
  return {...ue,value:!unplanned && hours>0 ? ue.value : null};
}

app.post('/api/planning/employees', asyncRoute(async (req, res) => {
  const fullName = String(req.body?.fullName || '').trim();
  const role = planningRole(req.body?.role);
  if (!fullName) return res.status(400).json({ error: 'Укажите ФИО сотрудника' });
  const result = await pool.query(
    `INSERT INTO employees(full_name, role, active)
     VALUES($1,$2,TRUE)
     ON CONFLICT(full_name) DO UPDATE SET role = EXCLUDED.role, active = TRUE
     RETURNING *`,
    [fullName, role]
  );
  res.status(201).json(result.rows[0]);
}));

app.put('/api/planning/employees/:id', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const fullName = String(req.body?.fullName || '').trim();
  const role = planningRole(req.body?.role);
  if (!id) return res.status(400).json({ error: 'Не выбран сотрудник' });
  if (!fullName) return res.status(400).json({ error: 'Укажите ФИО сотрудника' });
  const result = await pool.query(
    `UPDATE employees SET full_name=$1, role=$2 WHERE id=$3 RETURNING *`,
    [fullName, role, id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Сотрудник не найден' });
  res.json(result.rows[0]);
}));

app.delete('/api/planning/employees/:id', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Не выбран сотрудник' });
  const result = await pool.query('DELETE FROM employees WHERE id = $1 RETURNING *', [id]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Сотрудник не найден' });
  res.json({ ok: true, deleted: true, item: result.rows[0] });
}));

app.get('/api/planning/overview', asyncRoute(async (req, res) => {
  const month = normalizeMonth(req.query.month);
  const workDate = normalizeWorkDate(req.query.workDate);
  const employeeId = req.query.employeeId ? Number(req.query.employeeId) : null;
  const empParams = [];
  let empWhere = 'WHERE e.active = TRUE';
  if (employeeId) { empParams.push(employeeId); empWhere += ` AND e.id = $${empParams.length}`; }
  const employees = await pool.query(`SELECT e.id, e.full_name, e.role FROM employees e ${empWhere} ORDER BY e.full_name`, empParams);
  const ids = employees.rows.map(e => e.id);
  if (!ids.length) return res.json({ month: month.slice(0,7), workDate, employees: [], summary: { planned_hours: 0, fact_hours: 0, tasks_count: 0 } });
  const tasks = await pool.query(`
    SELECT
      t.id, t.employee_id, t.title, t.planned_hours::float AS planned_hours, t.unplanned, t.comment, t.active,
      COALESCE(t.ue_coefficient, 1)::float AS ue_coefficient,
      -- Only a positive plan has a fixed UE value. Older zero-hour tasks may store 0.
      CASE WHEN NOT t.unplanned AND t.planned_hours>0 THEN
        COALESCE(t.ue_value,t.planned_hours/11.0 * COALESCE(t.ue_coefficient,1))
        ELSE COALESCE(sum(te.hours),0)/11.0 * COALESCE(t.ue_coefficient,1)
      END::float AS ue_value,
      COALESCE(sum(te.hours),0)::float AS fact_hours,
      de.hours::float AS day_hours,
      de.comment AS day_comment
    FROM planning_tasks t
    LEFT JOIN planning_time_entries te ON te.task_id = t.id
    LEFT JOIN planning_time_entries de ON de.task_id = t.id AND de.work_date = $2::date
    WHERE t.month = $1::date AND t.active = TRUE AND t.employee_id = ANY($3::int[])
    GROUP BY t.id, de.hours, de.comment
    ORDER BY t.unplanned, t.created_at, t.id
  `, [month, workDate, ids]);
  const byEmployee = new Map(employees.rows.map(e => [e.id, { ...e, tasks: [], summary: { planned_hours: 0, fact_hours: 0, tasks_count: 0 } }]));
  for (const t of tasks.rows) {
    const e = byEmployee.get(t.employee_id);
    if (!e) continue;
    e.tasks.push(t);
    e.summary.planned_hours += Number(t.planned_hours || 0);
    e.summary.fact_hours += Number(t.fact_hours || 0);
    e.summary.tasks_count += 1;
  }
  const list = [...byEmployee.values()];
  const summary = list.reduce((acc, e) => {
    acc.planned_hours += e.summary.planned_hours;
    acc.fact_hours += e.summary.fact_hours;
    acc.tasks_count += e.summary.tasks_count;
    return acc;
  }, { planned_hours: 0, fact_hours: 0, tasks_count: 0 });
  res.json({ month: month.slice(0,7), workDate, employees: list, summary });
}));

app.post('/api/planning/tasks', asyncRoute(async (req,res)=>{
  const b=req.body || {},employeeId=Number(b.employeeId),title=String(b.title || '').trim();
  const month=normalizeMonth(b.month),unplanned=asBool(b.unplanned,false);
  const hours=unplanned ? 0 : Number(b.plannedHours || 0),initial=b.initialTime;
  if(!employeeId || !title) return res.status(400).json({error:'Выберите сотрудника и укажите задачу'});
  if(!Number.isFinite(hours) || hours<0) return res.status(400).json({error:'Некорректные плановые часы'});
  let initialHours=0,workDate;
  if(initial) {
    initialHours=Number(initial.hours);workDate=normalizeWorkDate(initial.workDate);
    if(!Number.isFinite(initialHours) || initialHours<0) return res.status(400).json({error:'Некорректные фактические часы'});
  }
  const ue=calculatePlanningUE(hours,b.ueRating,unplanned);
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    if(!(await c.query('SELECT id FROM employees WHERE id=$1 AND active=TRUE',[employeeId])).rows.length)
      throw Object.assign(new Error('Выберите активного сотрудника технического справочника'),{status:400});
    const result=await c.query(`INSERT INTO planning_tasks(employee_id,month,title,planned_hours,unplanned,
      comment,active,employee_table_migrated,ue_coefficient,ue_value,ue_complexity,ue_uncertainty,ue_impact,ue_multi,ue_urgency)
      VALUES($1,$2,$3,$4,$5,$6,TRUE,TRUE,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [employeeId,month,title,hours,unplanned,String(b.comment || '').trim(),ue.coefficient,ue.value,
        ue.rating.complexity,ue.rating.uncertainty,ue.rating.impact,ue.rating.multi,ue.rating.urgency]);
    if(initial) await c.query(`INSERT INTO planning_time_entries(task_id,work_date,hours,comment)
      VALUES($1,$2,$3,$4)`,[result.rows[0].id,workDate,initialHours,String(initial.comment || '').trim()]);
    await c.query('COMMIT');res.status(201).json(result.rows[0]);
  } catch(e) {await c.query('ROLLBACK');throw e;} finally {c.release();}
}));

app.put('/api/planning/tasks/:id', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const title = String(req.body?.title || '').trim();
  const plannedHours = req.body?.plannedHours === '' || req.body?.plannedHours == null ? 0 : Number(req.body.plannedHours);
  const comment = req.body?.comment == null ? undefined : String(req.body.comment || '').trim();
  if (!id) return res.status(400).json({ error: 'Не выбрана задача' });
  if (!title) return res.status(400).json({ error: 'Укажите задачу' });
  if(!Number.isFinite(plannedHours) || plannedHours<0) return res.status(400).json({error:'Некорректные плановые часы'});
  const result = await pool.query(
    `UPDATE planning_tasks
     SET title=$1,
         planned_hours=CASE WHEN unplanned THEN 0 ELSE $2::numeric END,
         comment=COALESCE($3, comment),
         ue_value=CASE
           WHEN unplanned OR $2::numeric=0 THEN NULL
           WHEN ue_coefficient IS NULL AND planned_hours>0 THEN ue_value
           ELSE ($2::numeric / 11.0) * ue_coefficient
         END,
         updated_at=now()
     WHERE id=$4 RETURNING *`,
    [title, Number.isFinite(plannedHours) ? plannedHours : 0, comment, id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Задача не найдена' });
  res.json(result.rows[0]);
}));

app.delete('/api/planning/tasks/:id', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Не выбрана задача' });
  const result = await pool.query('DELETE FROM planning_tasks WHERE id = $1 RETURNING *', [id]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Задача не найдена' });
  res.json({ ok: true, deleted: true, item: result.rows[0] });
}));

app.post('/api/planning/time', asyncRoute(async (req, res) => {
  const taskId = Number(req.body?.taskId);
  const workDate = normalizeWorkDate(req.body?.workDate);
  const hours = Number(req.body?.hours || 0);
  const comment = String(req.body?.comment || '').trim();
  if (!taskId) return res.status(400).json({ error: 'Не выбрана задача' });
  if (!Number.isFinite(hours) || hours < 0) return res.status(400).json({ error: 'Некорректное количество часов' });
  const result = await pool.query(
    `INSERT INTO planning_time_entries(task_id, work_date, hours, comment)
     VALUES($1,$2::date,$3,$4)
     ON CONFLICT(task_id, work_date) DO UPDATE SET hours=EXCLUDED.hours, comment=EXCLUDED.comment, updated_at=now()
     RETURNING *`,
    [taskId, workDate, hours, comment]
  );
  res.status(201).json(result.rows[0]);
}));

app.get('/api/planning/history', asyncRoute(async (req, res) => {
  const employeeId = Number(req.query.employeeId);
  if (!employeeId) return res.status(400).json({ error: 'Выберите сотрудника' });
  const today = UE.today();
  const dateTo = normalizeHistoryDate(req.query.dateTo, today);
  const dateFrom = normalizeHistoryDate(req.query.dateFrom, dateTo.slice(0,7) + '-01');
  if(dateFrom>dateTo) return res.status(400).json({error:'Дата начала позже даты окончания'});

  const tasksResult = await pool.query(`
    WITH bounds AS (
      SELECT to_char(m,'YYYY-MM') AS work_month,
        GREATEST(m::date,$2::date) AS date_start,
        LEAST((m+interval '1 month'-interval '1 day')::date,$3::date) AS date_end
      FROM generate_series(date_trunc('month',$2::date),date_trunc('month',$3::date),interval '1 month') m
    ), base AS (
      SELECT t.id,t.title,t.planned_hours::float AS planned_hours,t.unplanned,t.comment,
        COALESCE(t.ue_coefficient,1)::float AS ue_coefficient,t.ue_value::float AS stored_ue,
        to_char(t.month,'YYYY-MM') AS task_month,b.work_month,
        COALESCE(sum(CASE WHEN te.work_date<b.date_start THEN te.hours ELSE 0 END),0)::float AS before_hours,
        COALESCE(sum(CASE WHEN te.work_date BETWEEN b.date_start AND b.date_end THEN te.hours ELSE 0 END),0)::float AS fact_hours,
        min(te.work_date) FILTER(WHERE te.work_date BETWEEN b.date_start AND b.date_end) AS first_work_date,
        max(te.work_date) FILTER(WHERE te.work_date BETWEEN b.date_start AND b.date_end) AS last_work_date,
        count(*) FILTER(WHERE te.work_date BETWEEN b.date_start AND b.date_end)::int AS entries_count
      FROM planning_tasks t CROSS JOIN bounds b
      LEFT JOIN planning_time_entries te ON te.task_id=t.id
      WHERE t.employee_id=$1 AND t.active=TRUE
      GROUP BY t.id,b.work_month,b.date_start,b.date_end
    ), earned AS (
      SELECT *,CASE WHEN NOT unplanned AND planned_hours>0 THEN
        COALESCE(stored_ue,planned_hours/11.0*ue_coefficient)*
          (LEAST(1.0,(before_hours+fact_hours)/planned_hours)-LEAST(1.0,before_hours/planned_hours))
        ELSE fact_hours/11.0*ue_coefficient END::float AS earned_ue
      FROM base WHERE fact_hours>0
    ) SELECT *,earned_ue/fact_hours*100 AS ue_per_hour_pct,
      earned_ue/(fact_hours/11.0)*100 AS productivity_pct
      FROM earned ORDER BY work_month DESC,unplanned,title
  `,[employeeId,dateFrom,dateTo]);

  const monthsResult = await pool.query(`
    WITH task_months AS (
      SELECT DISTINCT
        t.id,
        to_char(date_trunc('month', te.work_date), 'YYYY-MM') AS month,
        t.planned_hours::float AS planned_hours,
        t.unplanned
      FROM planning_tasks t
      JOIN planning_time_entries te ON te.task_id = t.id AND te.work_date BETWEEN $2::date AND $3::date
      WHERE t.employee_id = $1 AND t.active = TRUE
    ), fact_months AS (
      SELECT
        t.id,
        to_char(date_trunc('month', te.work_date), 'YYYY-MM') AS month,
        sum(te.hours)::float AS fact_hours
      FROM planning_tasks t
      JOIN planning_time_entries te ON te.task_id = t.id AND te.work_date BETWEEN $2::date AND $3::date
      WHERE t.employee_id = $1 AND t.active = TRUE
      GROUP BY t.id, to_char(date_trunc('month', te.work_date), 'YYYY-MM')
    )
    SELECT
      tm.month,
      COALESCE(sum(tm.planned_hours),0)::float AS planned_hours,
      COALESCE(sum(fm.fact_hours),0)::float AS fact_hours,
      count(tm.id)::int AS tasks_count,
      COALESCE(sum(CASE WHEN tm.unplanned THEN fm.fact_hours ELSE 0 END),0)::float AS unplanned_hours
    FROM task_months tm
    LEFT JOIN fact_months fm ON fm.id = tm.id AND fm.month = tm.month
    GROUP BY tm.month
    ORDER BY tm.month DESC
  `, [employeeId, dateFrom, dateTo]);

  const seenTasks=new Set();
  const summary = tasksResult.rows.reduce((acc, t) => {
    if(!seenTasks.has(t.id)) {acc.planned_hours += Number(t.planned_hours || 0);acc.tasks_count += 1;seenTasks.add(t.id);}
    acc.fact_hours += Number(t.fact_hours || 0);
    acc.earned_ue += Number(t.earned_ue || 0);
    return acc;
  }, { planned_hours: 0, fact_hours: 0, earned_ue: 0, tasks_count: 0 });
  summary.productivity_pct = summary.fact_hours > 0
    ? summary.earned_ue / (summary.fact_hours / 11) * 100
    : 0;

  res.json({ employeeId, dateFrom, dateTo, summary, tasks: tasksResult.rows, months: monthsResult.rows });
}));


app.get('/api/planning/productivity', asyncRoute(async (req, res) => {
  const today = UE.today();
  const dateTo = normalizeHistoryDate(req.query.dateTo, today);
  const dateFrom = normalizeHistoryDate(req.query.dateFrom, dateTo.slice(0,7) + '-01');
  if(dateFrom>dateTo) return res.status(400).json({error:'Дата начала позже даты окончания'});

  const result = await pool.query(`
    WITH per_task AS (
      SELECT
        t.id,
        t.employee_id,
        t.planned_hours::float AS planned_hours,
        t.ue_value::float AS stored_ue, t.unplanned AS is_unplanned, COALESCE(t.ue_coefficient,1)::float AS rate_coefficient,
        COALESCE(sum(CASE WHEN te.work_date < $1::date THEN te.hours ELSE 0 END),0)::float AS before_hours,
        COALESCE(sum(CASE WHEN te.work_date BETWEEN $1::date AND $2::date THEN te.hours ELSE 0 END),0)::float AS period_fact_hours
      FROM planning_tasks t
      LEFT JOIN planning_time_entries te ON te.task_id = t.id
      WHERE t.active = TRUE
      GROUP BY t.id
    ),
    earned AS (
      SELECT *,
        CASE
          WHEN NOT is_unplanned AND planned_hours > 0 THEN
            COALESCE(stored_ue, planned_hours / 11.0 * rate_coefficient)
            * (
                LEAST(1.0, (before_hours + period_fact_hours) / planned_hours)
                - LEAST(1.0, before_hours / planned_hours)
              )
          ELSE period_fact_hours / 11.0 * rate_coefficient
        END::float AS earned_ue
      FROM per_task
    )
    SELECT
      e.id,
      e.full_name,
      COALESCE(sum(er.period_fact_hours),0)::float AS fact_hours,
      COALESCE(sum(er.earned_ue),0)::float AS earned_ue,
      CASE
        WHEN COALESCE(sum(er.period_fact_hours),0) > 0
          THEN COALESCE(sum(er.earned_ue),0) / (COALESCE(sum(er.period_fact_hours),0) / 11.0) * 100
        ELSE 0
      END::float AS productivity_pct,
      count(er.id) FILTER (WHERE er.period_fact_hours > 0)::int AS tasks_count
    FROM employees e
    LEFT JOIN earned er ON er.employee_id = e.id
    WHERE e.active = TRUE
    GROUP BY e.id, e.full_name
    ORDER BY productivity_pct DESC, e.full_name
  `, [dateFrom, dateTo]);

  res.json({ dateFrom, dateTo, employees: result.rows });
}));

app.get('/api/planning/history-task-days', asyncRoute(async (req, res) => {
  const taskId = Number(req.query.taskId);
  if (!taskId) return res.status(400).json({ error: 'Не выбрана задача' });
  const today = UE.today();
  const dateTo = normalizeHistoryDate(req.query.dateTo, today);
  const dateFrom = normalizeHistoryDate(req.query.dateFrom, dateTo.slice(0,7) + '-01');
  if(dateFrom>dateTo) return res.status(400).json({error:'Дата начала позже даты окончания'});
  const result = await pool.query(`
    SELECT work_date, hours::float AS hours, comment
    FROM planning_time_entries
    WHERE task_id = $1 AND work_date BETWEEN $2::date AND $3::date
    ORDER BY work_date, id
  `, [taskId, dateFrom, dateTo]);
  res.json({ taskId, dateFrom, dateTo, entries: result.rows });
}));


require('./audioguides').mountAudioguides(app,pool,asyncRoute,requireAdmin);
require('./monthly_templates').mountTemplates(app,pool,asyncRoute,requireAdmin);
require('./management_report').mountReports(app,pool,asyncRoute);
require('./rail_turnouts').mountRailTurnouts(app,pool,asyncRoute);

const entities = {
  rail_turnout_work_types: { table:'rail_turnout_work_types',fields:['name','active'],order:'active DESC,name' },
  audio_guide_problems: { table:'audio_guide_problems',fields:['name','active'],order:'active DESC,name' },
  employees: {
    table: 'employees',
    fields: ['full_name', 'role', 'active'],
    order: 'active DESC, full_name',
  },
  locomotives: {
    table: 'locomotives',
    fields: ['number', 'model', 'section', 'comment', 'current_status', 'active'],
    order: 'active DESC, number',
  },
  cars: {
    table: 'cars',
    fields: ['number', 'section', 'comment', 'current_status', 'photo_path', 'active'],
    order: 'active DESC, number',
  },
  parts: {
    table: 'parts',
    fields: ['article', 'name', 'unit', 'balance', 'min_balance', 'active'],
    order: 'active DESC, article',
  },
  car_parts: {
    table: 'car_parts',
    fields: ['article', 'name', 'unit', 'balance', 'min_balance', 'active'],
    order: 'active DESC, article',
  },
  reason_categories: {
    table: 'reason_categories',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  accident_types: {
    table: 'accident_types',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  actions: {
    table: 'actions',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  entry_types: {
    table: 'entry_types',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  statuses: {
    table: 'statuses',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  car_actions: {
    table: 'car_actions',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  car_accident_types: {
    table: 'car_accident_types',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  car_reason_categories: {
    table: 'car_reason_categories',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  car_entry_types: {
    table: 'car_entry_types',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
  car_statuses: {
    table: 'car_statuses',
    fields: ['name', 'active'],
    order: 'active DESC, name',
  },
};

app.get('/api/admin/:entity', requireAdmin, asyncRoute(async (req, res) => {
  const cfg = entities[req.params.entity];
  if (!cfg) return res.status(404).json({ error: 'Неизвестный справочник' });
  const result = await pool.query(`SELECT * FROM ${cfg.table} ORDER BY ${cfg.order}`);
  res.json(result.rows);
}));


function normalizeAdminValue(field, value) {
  if (field === 'active') return asBool(value);
  if (value == null) return value;
  if (typeof value === 'string') return value.trim();
  return value;
}

function validWorkTypeName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100;
}

function cleanPartBody(body) {
  return {
    article: String(body.article || '').trim(),
    name: String(body.name || '').trim(),
    unit: String(body.unit || 'шт').trim() || 'шт',
    balance: body.balance === '' || body.balance == null ? null : Number(body.balance),
    min_balance: body.min_balance === '' || body.min_balance == null ? 0 : Number(body.min_balance),
    active: asBool(body.active),
  };
}

app.post('/api/admin/:entity', requireAdmin, asyncRoute(async (req, res) => {
  const cfg = entities[req.params.entity];
  if (!cfg) return res.status(404).json({ error: 'Неизвестный справочник' });
  const body = req.body || {};
  if (cfg.table === 'rail_turnout_work_types' && !validWorkTypeName(body.name))
    return res.status(400).json({ error: 'Введите название вида работы до 100 символов.' });

  if (req.params.entity === 'parts' || req.params.entity === 'car_parts') {
    const part = cleanPartBody(body);
    if (!part.article) return res.status(400).json({ error: 'Укажите артикул запчасти' });

    const partTable = req.params.entity === 'car_parts' ? 'car_parts' : 'parts';
    const existing = await pool.query(`SELECT id FROM ${partTable} WHERE lower(article) = lower($1) LIMIT 1`, [part.article]);
    let result;
    if (existing.rows[0]) {
      result = await pool.query(
        `UPDATE ${partTable}
         SET article=$1, name=$2, unit=$3, balance=$4, min_balance=$5, active=$6
         WHERE id=$7
         RETURNING *`,
        [part.article, part.name, part.unit, part.balance, part.min_balance, part.active, existing.rows[0].id]
      );
    } else {
      result = await pool.query(
        `INSERT INTO ${partTable}(article, name, unit, balance, min_balance, active)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING *`,
        [part.article, part.name, part.unit, part.balance, part.min_balance, part.active]
      );
    }
    return res.status(201).json(result.rows[0]);
  }

  const fields = cfg.fields.filter(f => f in body);
  if (!fields.length) return res.status(400).json({ error: 'Нет данных для сохранения' });
  const params = fields.map((f) => normalizeAdminValue(f, body[f]));
  if (cfg.table === 'rail_turnout_work_types') {
    fields.push('code');
    params.push('work-' + crypto.randomUUID());
  }
  const placeholders = fields.map((_, i) => `$${i + 1}`).join(',');
  const result = await pool.query(
    `INSERT INTO ${cfg.table}(${fields.join(',')}) VALUES(${placeholders}) RETURNING *`,
    params
  );
  res.status(201).json(result.rows[0]);
}));

app.put('/api/admin/:entity/:id', requireAdmin, asyncRoute(async (req, res) => {
  const cfg = entities[req.params.entity];
  if (!cfg) return res.status(404).json({ error: 'Неизвестный справочник' });
  const body = req.body || {};
  if (cfg.table === 'rail_turnout_work_types' && 'name' in body && !validWorkTypeName(body.name))
    return res.status(400).json({ error: 'Введите название вида работы до 100 символов.' });
  const id = Number(req.params.id);

  if (req.params.entity === 'parts' || req.params.entity === 'car_parts') {
    const part = cleanPartBody(body);
    if (!part.article) return res.status(400).json({ error: 'Укажите артикул запчасти' });
    const partTable = req.params.entity === 'car_parts' ? 'car_parts' : 'parts';
    const duplicate = await pool.query(`SELECT id FROM ${partTable} WHERE lower(article) = lower($1) AND id <> $2 LIMIT 1`, [part.article, id]);
    if (duplicate.rows[0]) return res.status(409).json({ error: 'Такой артикул уже есть в справочнике' });
    const result = await pool.query(
      `UPDATE ${partTable}
       SET article=$1, name=$2, unit=$3, balance=$4, min_balance=$5, active=$6
       WHERE id=$7
       RETURNING *`,
      [part.article, part.name, part.unit, part.balance, part.min_balance, part.active, id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Запчасть не найдена' });
    return res.json(result.rows[0]);
  }

  const fields = cfg.fields.filter(f => f in body);
  if (!fields.length) return res.status(400).json({ error: 'Нет данных для изменения' });
  const params = fields.map((f) => normalizeAdminValue(f, body[f]));
  params.push(id);
  const setSql = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
  const result = await pool.query(
    `UPDATE ${cfg.table} SET ${setSql} WHERE id = $${params.length} RETURNING *`,
    params
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Запись не найдена' });
  res.json(result.rows[0]);
}));

app.delete('/api/admin/:entity/:id', requireAdmin, asyncRoute(async (req, res) => {
  const cfg = entities[req.params.entity];
  if (!cfg) return res.status(404).json({ error: 'Неизвестный справочник' });
  const result = await pool.query(`UPDATE ${cfg.table} SET active = FALSE WHERE id = $1 RETURNING *`, [Number(req.params.id)]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Запись не найдена' });
  res.json({ ok: true, item: result.rows[0] });
}));

app.use((err, req, res, next) => {
  if(!err.status || err.status>=500) console.error(err);
  const message = err.code === '23505' ? 'Такая запись уже есть в справочнике' : (err.message || 'Ошибка сервера');
  res.status(err.status || (err.code === '23505' ? 409 : 500)).json({ error: message });
});

return app;
}

async function start() {
  require('dotenv').config();
  if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL не указан. Рабочий .env должен остаться на сервере.');
  for (const key of ['SITE_LOGIN','SITE_PASSWORD','ADMIN_TOKEN']) {
    const value=process.env[key]?.trim();
    if (!value || value==='EXISTING_'+key) throw new Error('Задайте '+key+' в окружении перед запуском LocoTO.');
  }
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:10});
  try {
    await require('./schema').verify(pool);
    const {generateCurrentMonth}=require('./monthly_templates');
    await generateCurrentMonth(pool);
    let generating=false;
    const timer=setInterval(async()=>{
      if(generating)return;generating=true;
      try {await generateCurrentMonth(pool);} catch(e){console.error('Не удалось создать задачи по шаблонам:',e.message);}
      finally {generating=false;}
    },60000);
    timer.unref();
    const server=createApp(pool).listen(Number(process.env.PORT || 3000),'0.0.0.0',()=>console.log('LocoTO запущен'));
    const close=()=>{clearInterval(timer);server.close(()=>pool.end());};
    process.once('SIGTERM',close);process.once('SIGINT',close);
    return {server,pool};
  } catch(e) {await pool.end();throw e;}
}
module.exports={createApp,start};
if(require.main===module) start().catch(e=>{console.error(e.message);process.exitCode=1;});
