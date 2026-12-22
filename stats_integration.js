'use strict';

// Only SELECT queries. This module does not create or alter database objects.
// Mount it before the site's normal login middleware. A separate URL key
// allows ChatGPT MCP and scheduled read-only clients to access these routes.
const crypto = require('crypto');
const {accidentSQL}=require('./rail_stats');

const DEFAULT_ZONE = process.env.LOCO_STATS_TZ || 'Europe/Moscow';
const MAX_DAYS = 366;

function todayAtZone(zone = DEFAULT_ZONE) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const obj = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${obj.year}-${obj.month}-${obj.day}`;
}

function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return false;
  const value = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(value.getTime()) && value.toISOString().slice(0, 10) === date;
}
function dayShift(date, days) {
  const dt = new Date(`${date}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
function monthStart(date) { return `${date.slice(0, 7)}-01`; }
function monthEnd(date) {
  return dayShift(`${date.slice(0, 7)}-01`, 32).slice(0, 7) + '-01';
}
function clampText(value, max = 80) { return String(value || '').trim().slice(0, max); }
function resolvePeriod(raw = {}) {
  const today = todayAtZone();
  const period = clampText(raw.period || '7d', 30);
  let dateFrom, dateTo;
  if (raw.dateFrom != null || raw.dateTo != null) {
    dateFrom = String(raw.dateFrom || dayShift(today, -6));
    dateTo = String(raw.dateTo || today);
  } else if (period === 'today') {
    dateFrom = today; dateTo = today;
  } else if (period === 'yesterday') {
    dateFrom = dayShift(today, -1); dateTo = dateFrom;
  } else if (period === '7d' || period === 'week' || period === 'last7') {
    dateFrom = dayShift(today, -6); dateTo = today;
  } else if (period === '30d' || period === 'last30') {
    dateFrom = dayShift(today, -29); dateTo = today;
  } else if (period === 'month' || period === 'this_month') {
    dateFrom = monthStart(today); dateTo = today;
  } else if (period === 'previous_month') {
    dateTo = dayShift(monthStart(today), -1);
    dateFrom = monthStart(dateTo);
  } else {
    throw new Error('Период: today, yesterday, 7d, 30d, month, previous_month или dateFrom/dateTo.');
  }
  if (!validDate(dateFrom) || !validDate(dateTo)) throw new Error('Некорректная дата. Формат YYYY-MM-DD.');
  const nDays = Math.round((Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86400000) + 1;
  if (nDays <= 0 || nDays > MAX_DAYS) throw new Error(`Выберите диапазон от 1 до ${MAX_DAYS} дней.`);
  const section = clampText(raw.section, 100) || null;
  const carRoute = clampText(raw.carRoute, 100) || null;
  return { dateFrom, dateTo, days: nDays, section, carRoute, timezone: DEFAULT_ZONE };
}

function num(value) { return Number(value || 0); }
function rows(result) { return result?.rows || []; }
function first(result) { return rows(result)[0] || {}; }
const RAIL_DATE = "r.performed_at >= $1::date AND r.performed_at < ($2::date + INTERVAL '1 day')";
const CAR_DATE = "r.performed_at >= $1::date AND r.performed_at < ($2::date + INTERVAL '1 day')";

async function getStats(pool, params = {}) {
  const period = resolvePeriod(params);
  const railArgs = [period.dateFrom, period.dateTo, period.section];
  const carArgs = [period.dateFrom, period.dateTo, period.carRoute];
  const railWhere = `${RAIL_DATE} AND ($3::text IS NULL OR l.section = $3)`;
  const carWhere = `${CAR_DATE} AND ($3::text IS NULL OR r.section ILIKE ('%' || $3 || '%'))`;

  const sql = {
    railCounts: `SELECT count(*)::int AS records,
      count(*) FILTER (WHERE ${accidentSQL()})::int AS accidents,
      count(*) FILTER (WHERE NOT ${accidentSQL()})::int AS services
      FROM maintenance_records r
      LEFT JOIN entry_types et ON et.id = r.entry_type_id
      LEFT JOIN locomotives l ON l.id = r.locomotive_id
      WHERE ${railWhere}`,
    carCounts: `SELECT count(*)::int AS records,
      count(*) FILTER (WHERE r.entry_type = 'Авария автомобиля')::int AS accidents,
      count(*) FILTER (WHERE r.entry_type IS DISTINCT FROM 'Авария автомобиля')::int AS services
      FROM car_records r WHERE ${carWhere}`,
    railStatus: `SELECT current_status AS status, count(*)::int AS count FROM locomotives
      WHERE active = TRUE AND ($1::text IS NULL OR section = $1)
      GROUP BY current_status ORDER BY count DESC, current_status`,
    carStatus: `SELECT current_status AS status, count(*)::int AS count FROM cars
      WHERE active = TRUE GROUP BY current_status ORDER BY count DESC, current_status`,
    topLocos: `SELECT l.number, l.model, l.section, count(*)::int AS records,
      count(*) FILTER (WHERE ${accidentSQL()})::int AS accidents,
      max(r.performed_at) AS last_record
      FROM maintenance_records r
      JOIN locomotives l ON l.id = r.locomotive_id
      LEFT JOIN entry_types et ON et.id = r.entry_type_id
      WHERE ${railWhere} GROUP BY l.id, l.number, l.model, l.section
      ORDER BY accidents DESC, records DESC, last_record DESC LIMIT 15`,
    topCars: `SELECT c.number, c.section AS main_route, count(*)::int AS records,
      count(*) FILTER (WHERE r.entry_type = 'Авария автомобиля')::int AS accidents,
      max(r.performed_at) AS last_record
      FROM car_records r JOIN cars c ON c.id = r.car_id
      WHERE ${carWhere} GROUP BY c.id, c.number, c.section
      ORDER BY accidents DESC, records DESC, last_record DESC LIMIT 15`,
    railAccTypes: `SELECT COALESCE(at.name, NULLIF(trim(r.reason), ''), 'Не указан') AS type,
      count(*)::int AS count
      FROM maintenance_records r
      LEFT JOIN entry_types et ON et.id = r.entry_type_id
      LEFT JOIN accident_types at ON at.id = r.accident_type_id
      LEFT JOIN locomotives l ON l.id = r.locomotive_id
      WHERE ${railWhere} AND ${accidentSQL()}
      GROUP BY 1 ORDER BY count DESC, type LIMIT 20`,
    carAccTypes: `SELECT COALESCE(NULLIF(trim(r.issue_type), ''), NULLIF(trim(r.reason), ''), 'Не указан') AS type,
      count(*)::int AS count
      FROM car_records r WHERE ${carWhere} AND r.entry_type = 'Авария автомобиля'
      GROUP BY 1 ORDER BY count DESC, type LIMIT 20`,
    railBlocks: `SELECT COALESCE(NULLIF(trim(l.section), ''), 'Без секции') AS section,
      r.block, count(*)::int AS count
      FROM maintenance_records r JOIN locomotives l ON l.id = r.locomotive_id
      LEFT JOIN entry_types et ON et.id = r.entry_type_id
      WHERE ${railWhere} AND ${accidentSQL()}
        AND r.block IS NOT NULL AND trim(r.block) <> ''
      GROUP BY 1, r.block ORDER BY count DESC, section, r.block LIMIT 20`,
    railParts: `SELECT p.article, p.name, p.unit, sum(rp.qty)::float AS quantity,
      count(DISTINCT rp.record_id)::int AS services
      FROM record_parts rp JOIN parts p ON p.id = rp.part_id
      JOIN maintenance_records r ON r.id = rp.record_id
      LEFT JOIN locomotives l ON l.id = r.locomotive_id
      WHERE ${railWhere} GROUP BY p.id, p.article, p.name, p.unit
      ORDER BY quantity DESC, p.article LIMIT 20`,
    carParts: `SELECT p.article, p.name, p.unit, sum(rp.qty)::float AS quantity,
      count(DISTINCT rp.record_id)::int AS services
      FROM car_record_parts rp JOIN car_parts p ON p.id = rp.part_id
      JOIN car_records r ON r.id = rp.record_id
      WHERE ${carWhere} GROUP BY p.id, p.article, p.name, p.unit
      ORDER BY quantity DESC, p.article LIMIT 20`,
    lowStocks: `SELECT
      (SELECT count(*)::int FROM parts WHERE active = TRUE AND balance IS NOT NULL AND min_balance IS NOT NULL AND balance <= min_balance) AS rail,
      (SELECT count(*)::int FROM car_parts WHERE active = TRUE AND balance IS NOT NULL AND min_balance IS NOT NULL AND balance <= min_balance) AS cars`,
    productivity: `WITH per_task AS (
       SELECT t.id, t.employee_id, t.planned_hours::float AS planned_hours,
         t.ue_value::float AS stored_ue,t.unplanned,COALESCE(t.ue_coefficient,1)::float AS ue_coefficient,
         COALESCE(sum(CASE WHEN te.work_date < $1::date THEN te.hours ELSE 0 END),0)::float AS before_hours,
         COALESCE(sum(CASE WHEN te.work_date BETWEEN $1::date AND $2::date THEN te.hours ELSE 0 END),0)::float AS period_fact_hours
       FROM planning_tasks t LEFT JOIN planning_time_entries te ON te.task_id = t.id
       WHERE t.active = TRUE GROUP BY t.id
     ), earned AS (
       SELECT *, CASE WHEN NOT unplanned AND planned_hours > 0 THEN
         COALESCE(stored_ue, planned_hours / 11.0 * ue_coefficient)
         * (LEAST(1.0,(before_hours + period_fact_hours) / planned_hours)
            - LEAST(1.0,before_hours / planned_hours))
       ELSE period_fact_hours / 11.0 * ue_coefficient END::float AS earned_ue
       FROM per_task
     )
     SELECT e.full_name, COALESCE(sum(er.period_fact_hours),0)::float AS hours,
       COALESCE(sum(er.earned_ue),0)::float AS earned_ue,
       CASE WHEN COALESCE(sum(er.period_fact_hours),0) > 0
         THEN COALESCE(sum(er.earned_ue),0) / (sum(er.period_fact_hours) / 11.0) * 100
       ELSE 0 END::float AS productivity_percent
     FROM employees e LEFT JOIN earned er ON er.employee_id = e.id
     WHERE e.active = TRUE GROUP BY e.id, e.full_name
     ORDER BY productivity_percent DESC, e.full_name LIMIT 100`
  };
  const results = await Promise.all([
    pool.query(sql.railCounts, railArgs), pool.query(sql.carCounts, carArgs),
    pool.query(sql.railStatus, [period.section]), pool.query(sql.carStatus),
    pool.query(sql.topLocos, railArgs), pool.query(sql.topCars, carArgs),
    pool.query(sql.railAccTypes, railArgs), pool.query(sql.carAccTypes, carArgs),
    pool.query(sql.railBlocks, railArgs), pool.query(sql.railParts, railArgs),
    pool.query(sql.carParts, carArgs), pool.query(sql.lowStocks),
    pool.query(sql.productivity, [period.dateFrom, period.dateTo])
  ]);
  const [rail, cars, trainStatuses, carStatuses, topLocos, topCars,
    railTypes, carTypes, railBlocks, railParts, carParts, lowStocks, productivity] = results;
  const fleetBucket = items => {
    const byStatus = rows(items);
    let onLayout = 0, reserve = 0, onRepair = 0, other = 0;
    for (const it of byStatus) {
      const status = String(it.status || '').toLowerCase();
      const qty = num(it.count);
      if (status === 'на макете' || status === 'поставлен обратно') onLayout += qty;
      else if (status === 'в запасе') reserve += qty;
      else if (/(ремонт|то$|провер|сломан|вышел из строя|ожидает запчасти|снят с линии)/i.test(status)) onRepair += qty;
      else other += qty;
    }
    return { on_layout: onLayout, reserve, on_maintenance: onRepair, other, by_status: byStatus };
  };
  return {
    source: 'LocoTO / mirvich.ru', generated_at: new Date().toISOString(),
    period,
    railway: { counts: first(rail), fleet: fleetBucket(trainStatuses),
      frequent_trains: rows(topLocos), accident_types: rows(railTypes),
      accident_blocks: rows(railBlocks), used_parts: rows(railParts) },
    automobiles: { counts: first(cars), fleet: fleetBucket(carStatuses),
      frequent_cars: rows(topCars), accident_types: rows(carTypes), used_parts: rows(carParts) },
    supplies: { low_stock_count: first(lowStocks) },
    planning: { employees: rows(productivity) },
    notes: [
      'Количество техники по статусам — текущий снимок; не историческое значение за период.',
      'Производительность рассчитана по действующей формуле LocoTO на основании фактических часов и УЕ.',
      'Использование запчастей считается по датам записей ТО/ремонта, а не по дате документа списания.'
    ]
  };
}

function russianList(items, format, max = 4) {
  if (!items?.length) return 'нет записей';
  return items.slice(0, max).map(format).join('; ');
}
function fmtNumber(value) { return num(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 }); }
function formatReport(data) {
  const r = data.railway, c = data.automobiles, period = data.period;
  const topStaff = (data.planning.employees || []).filter(e => num(e.hours) > 0).slice(0, 4);
  return [
    `LocoTO — отчёт за ${period.dateFrom} — ${period.dateTo}`,
    '',
    `ЖД: ${num(r.counts.records)} записей, ${num(r.counts.accidents)} аварий, ${num(r.counts.services)} ТО/других работ.`,
    `Поезда сейчас: на макете ${r.fleet.on_layout}, в запасе ${r.fleet.reserve}, на ТО/ремонте ${r.fleet.on_maintenance}.`,
    `Частые неисправности ЖД: ${russianList(r.accident_types, x => `${x.type} (${x.count})`)}.`,
    `Проблемные участки: ${russianList(r.accident_blocks, x => `${x.section}, ${x.block} (${x.count})`)}.`,
    `Поезда с записями: ${russianList(r.frequent_trains, x => `${x.number} (${x.accidents} аварий, ${x.records} записей)`)}.`,
    '',
    `Авто: ${num(c.counts.records)} записей, ${num(c.counts.accidents)} аварий, ${num(c.counts.services)} ТО/других работ.`,
    `Автомобили сейчас: на макете ${c.fleet.on_layout}, в запасе ${c.fleet.reserve}, на ТО/ремонте ${c.fleet.on_maintenance}.`,
    `Типы аварий авто: ${russianList(c.accident_types, x => `${x.type} (${x.count})`)}.`,
    `Авто с записями: ${russianList(c.frequent_cars, x => `${x.number} (${x.accidents} аварий, ${x.records} записей)`)}.`,
    '',
    `Деталей с низким остатком: ЖД ${num(data.supplies.low_stock_count.rail)}, авто ${num(data.supplies.low_stock_count.cars)}.`,
    `Чаще использовались ЖД: ${russianList(r.used_parts, x => `${x.article} ${x.name} — ${fmtNumber(x.quantity)} ${x.unit || 'шт'}`)}.`,
    `Чаще использовались авто: ${russianList(c.used_parts, x => `${x.article} ${x.name} — ${fmtNumber(x.quantity)} ${x.unit || 'шт'}`)}.`,
    '',
    `Производительность (с внесёнными часами): ${russianList(topStaff, x => `${x.full_name}: ${fmtNumber(x.hours)} ч, ${fmtNumber(x.earned_ue)} УЕ, ${Math.round(num(x.productivity_percent))}%`)}.`,
    '',
    'Статусы техники показаны на текущий момент; результаты за период приведены по журналу.'
  ].join('\n');
}

function mcpTools() {
  const periodProperties = {
    period: { type: 'string', description: 'today, yesterday, 7d, 30d, month, previous_month; по умолчанию 7d', enum: ['today','yesterday','7d','30d','month','previous_month'] },
    dateFrom: { type: 'string', description: 'Начальная дата YYYY-MM-DD. Для собственного диапазона.', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    dateTo: { type: 'string', description: 'Конечная дата YYYY-MM-DD включительно.', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    section: { type: 'string', description: 'Секция ЖД, например Секция 1; необязательное значение.' },
    carRoute: { type: 'string', description: 'Часть названия маршрута автомобилей; необязательное значение.' }
  };
  const entries = [
    ['get_locoto_stats', 'Получить текущую статистику LocoTO: ЖД, авто, проблемные участки, запчасти, сотрудники, производительность за период.'],
    ['get_locoto_accidents', 'Получить статистику аварий локомотивов и автомобилей по типам, технике и участкам.'],
    ['get_locoto_parts', 'Получить использование запчастей ЖД и авто и количество позиций с низким остатком.'],
    ['get_locoto_productivity', 'Получить часы, УЕ и производительность сотрудников за период.'],
    ['get_locoto_report', 'Получить готовый краткий управленческий отчёт LocoTO для отправки по расписанию.']
  ];
  return entries.map(([name, description]) => ({
    name, description,
    inputSchema: { type: 'object', properties: periodProperties, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  }));
}

async function mcpRequest(pool, body) {
  if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return { jsonrpc: '2.0', id: body?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC request' } };
  }
  const id = body.id;
  const success = result => ({ jsonrpc:'2.0', id, result });
  const failure = (code, message) => ({ jsonrpc:'2.0', id, error:{ code, message } });
  if (id === undefined) return null; // accepted notifications (202)
  try {
    if (body.method === 'initialize') {
      const requested = String(body.params?.protocolVersion || '2025-11-25');
      return success({ protocolVersion: ['2025-03-26','2025-06-18','2025-11-25','2026-07-28'].includes(requested) ? requested : '2025-11-25',
        capabilities:{ tools:{ listChanged:false } }, serverInfo:{ name:'locoto-readonly', version:'1.0.0' },
        instructions:'Статистика музея LocoTO, только чтение. Пользуйтесь get_locoto_stats / get_locoto_report для запросов.' });
    }
    if (body.method === 'ping') return success({});
    if (body.method === 'tools/list') return success({ tools:mcpTools() });
    if (body.method === 'resources/list') return success({ resources:[] });
    if (body.method === 'prompts/list') return success({ prompts:[] });
    if (body.method === 'tools/call') {
      const name = String(body.params?.name || '');
      if (!mcpTools().some(t => t.name === name)) return failure(-32602, 'Unknown tool');
      const data = await getStats(pool, body.params?.arguments || {});
      let result = data;
      if (name === 'get_locoto_accidents') result = { period:data.period, railway:{ counts:data.railway.counts, accident_types:data.railway.accident_types, accident_blocks:data.railway.accident_blocks, frequent_trains:data.railway.frequent_trains }, automobiles:{ counts:data.automobiles.counts, accident_types:data.automobiles.accident_types, frequent_cars:data.automobiles.frequent_cars } };
      if (name === 'get_locoto_parts') result = { period:data.period, supplies:data.supplies, railway:data.railway.used_parts, automobiles:data.automobiles.used_parts };
      if (name === 'get_locoto_productivity') result = { period:data.period, employees:data.planning.employees };
      if (name === 'get_locoto_report') result = { period:data.period, report:formatReport(data) };
      return success({ content:[{ type:'text', text:JSON.stringify(result) }], structuredContent:result, isError:false });
    }
    return failure(-32601, 'Method not found');
  } catch (err) {
    return failure(-32602, err.message || 'Invalid tool parameters or query error');
  }
}

function mountIntegration(app, pool) {
  const validKey = candidate => {
    const key = String(process.env.LOCO_STATS_KEY || '');
    if (key.length < 16 || typeof candidate !== 'string') return false;
    const a = Buffer.from(key, 'utf8'), b = Buffer.from(candidate, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const authenticate = (req,res,next) => {
    if (!process.env.LOCO_STATS_KEY || process.env.LOCO_STATS_KEY.length < 16) {
      return res.status(503).json({ error:'Интеграция не настроена: задайте LOCO_STATS_KEY длиной не менее 16 символов.' });
    }
    if (!validKey(req.params.key)) return res.status(403).json({ error:'Неверный ключ интеграции' });
    res.setHeader('Cache-Control','no-store');
    next();
  };
  const handle = fn => async (req,res) => {
    try { await fn(req,res); }
    catch (err) { res.status(err.message?.includes('Период') || err.message?.includes('дат') || err.message?.includes('диапазон') ? 400 : 500).json({ error: err.message || 'Ошибка статистики' }); }
  };
  app.get('/api/integration/:key/health', authenticate, handle(async (_req,res) => {
    await pool.query('SELECT 1');
    res.json({ ok:true, service:'LocoTO statistics', read_only:true });
  }));
  app.get('/api/integration/:key/stats', authenticate, handle(async (req,res) => res.json(await getStats(pool, req.query))));
  app.get('/api/integration/:key/report', authenticate, handle(async (req,res) => {
    const data = await getStats(pool, req.query);
    const report = formatReport(data);
    if (req.query.format === 'text') return res.type('text/plain; charset=utf-8').send(report);
    res.json({ period:data.period, report, generated_at:data.generated_at });
  }));
  app.get('/mcp/:key', authenticate, (_req,res) => { res.setHeader('Allow','POST'); res.status(405).send('Use POST (Streamable HTTP MCP)'); });
  app.post('/mcp/:key', authenticate, handle(async (req,res) => {
    const origin = req.headers.origin;
    // No Origin is normal for MCP. Allow the site's own origin and ChatGPT origins.
    if (origin) {
      let host;
      try { host = new URL(origin).hostname.toLowerCase(); } catch(_err) { host = ''; }
      const ownHost = String(req.headers.host || '').split(':')[0].toLowerCase();
      if (![ownHost,'mirvich.ru','www.mirvich.ru','chatgpt.com','chat.openai.com'].includes(host))
        return res.status(403).json({ error:'Origin not permitted' });
    }
    if (!req.is('application/json')) return res.status(415).json({ error:'Use application/json' });
    const response = await mcpRequest(pool, req.body);
    if (response === null) return res.status(202).end();
    res.type('application/json').json(response);
  }));
}

module.exports = { mountIntegration, getStats, resolvePeriod, formatReport, mcpRequest, mcpTools };
