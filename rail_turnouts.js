'use strict';
const RailLayout = require('./public/rail-layout');
const { normalizeSection } = require('./public/rail-map');
const { accidentSQL } = require('./rail_stats');
const { validDate } = require('./public/ue');

const results = new Set(['ok', 'attention', 'work']);

function mountRailTurnouts(app, pool, wrap) {
  app.get('/api/rail/turnouts', wrap(async (req, res) => {
    const section = normalizeSection(req.query.section || '1');
    const board = RailLayout.layouts[section];
    if (!board) return res.status(400).json({ error: 'Выберите секцию от 1 до 3.' });
    const ids = board.turnouts.map(turnout => turnout.id);
    const [accidents, repairs, employees, workTypes] = await Promise.all([
      pool.query(`SELECT r.rail_turnout_id AS turnout_id,count(*)::int AS accident_count
        FROM maintenance_records r LEFT JOIN entry_types et ON et.id=r.entry_type_id
        WHERE r.rail_turnout_id=ANY($1::text[]) AND ${accidentSQL()}
        GROUP BY r.rail_turnout_id`, [ids]),
      pool.query(`SELECT DISTINCT ON (turnout_id) turnout_id,performed_at AS last_repair,result AS last_result,
        (count(*) OVER (PARTITION BY turnout_id))::int AS repair_count
        FROM rail_turnout_repairs WHERE turnout_id=ANY($1::text[])
        ORDER BY turnout_id,performed_at DESC,id DESC`, [ids]),
      pool.query('SELECT id,full_name FROM employees WHERE active=TRUE ORDER BY full_name'),
      pool.query('SELECT code,name FROM rail_turnout_work_types WHERE active=TRUE ORDER BY name'),
    ]);
    const byAccident = new Map(accidents.rows.map(row => [row.turnout_id, row.accident_count]));
    const byRepair = new Map(repairs.rows.map(row => [row.turnout_id, row]));
    res.json({
      section,
      employees: employees.rows,
      workTypes: workTypes.rows,
      turnouts: board.turnouts.map(({ id }) => ({
        id, accident_count: byAccident.get(id) || 0,
        repair_count: 0, last_repair: null, last_result: null, ...byRepair.get(id),
      })),
    });
  }));

  app.get('/api/rail/turnouts/:id', wrap(async (req, res) => {
    const turnout = RailLayout.turnout(req.params.id);
    if (!turnout) return res.status(404).json({ error: 'Стрелка не найдена на схеме.' });
    const [repairs, accidents] = await Promise.all([
      pool.query(`SELECT r.id,r.performed_at,r.kind,k.name AS kind_name,r.result,r.description,e.full_name AS employee
        FROM rail_turnout_repairs r LEFT JOIN employees e ON e.id=r.employee_id
        JOIN rail_turnout_work_types k ON k.code=r.kind
        WHERE r.turnout_id=$1 ORDER BY r.performed_at DESC,r.id DESC`, [turnout.id]),
      pool.query(`SELECT r.id,r.performed_at,r.block,r.reason,r.actions_text,r.comment,l.number AS locomotive,
        a.name AS accident_type FROM maintenance_records r
        LEFT JOIN entry_types et ON et.id=r.entry_type_id
        LEFT JOIN locomotives l ON l.id=r.locomotive_id
        LEFT JOIN accident_types a ON a.id=r.accident_type_id
        WHERE r.rail_turnout_id=$1 AND ${accidentSQL()}
        ORDER BY r.performed_at DESC,r.id DESC`, [turnout.id]),
    ]);
    res.json({ turnout, repairs: repairs.rows, accidents: accidents.rows });
  }));

  app.post('/api/rail/turnouts/:id/repairs', wrap(async (req, res) => {
    const turnout = RailLayout.turnout(req.params.id);
    if (!turnout) return res.status(404).json({ error: 'Стрелка не найдена на схеме.' });
    const { performedAt, kind, result, employeeId } = req.body || {};
    const description = String(req.body?.description || '').trim();
    if (!validDate(performedAt) || typeof kind !== 'string' || !kind || kind.length > 100 || !results.has(result) ||
        !description || description.length > 4000) {
      return res.status(400).json({ error: 'Укажите дату, вид работы, итог и описание до 4 000 символов.' });
    }
    const employee = employeeId == null || employeeId === '' ? null : Number(employeeId);
    if (employee !== null && (!Number.isInteger(employee) || employee < 1 || employee > 2147483647 ||
        !(await pool.query('SELECT 1 FROM employees WHERE id=$1 AND active=TRUE', [employee])).rows.length)) {
      return res.status(400).json({ error: 'Выберите действующего сотрудника.' });
    }
    const saved = await pool.query(`INSERT INTO rail_turnout_repairs
      (turnout_id,performed_at,employee_id,kind,result,description)
      SELECT $1,$2::date,$3,k.code,$5,$6 FROM rail_turnout_work_types k
      WHERE k.code=$4 AND k.active=TRUE RETURNING id`,
    [turnout.id, performedAt, employee, kind, result, description]);
    if (!saved.rows.length)
      return res.status(400).json({ error: 'Выберите действующий вид работы.' });
    res.status(201).json(saved.rows[0]);
  }));
}

module.exports = { mountRailTurnouts };
