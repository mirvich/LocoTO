'use strict';
const UE = require('./public/ue');

async function generateCurrentMonth(pool, now = new Date()) {
  const month = UE.today(now).slice(0,7) + '-01';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One generator per database, including during a rolling restart.
    await client.query('SELECT pg_advisory_xact_lock(64110302)');
    const templates = await client.query(`SELECT t.* FROM planning_templates t
      JOIN employees e ON e.id=t.employee_id AND e.active=TRUE
      WHERE t.active=TRUE AND t.start_month <= $1::date ORDER BY t.id`, [month]);
    let generated = 0;
    for (const t of templates.rows) {
      const run = await client.query(`INSERT INTO planning_template_runs(template_id, month)
        VALUES($1,$2::date) ON CONFLICT DO NOTHING RETURNING template_id`, [t.id,month]);
      if (!run.rows.length) continue;
      const ue = UE.calculate(t.planned_hours, {
        complexity:t.ue_complexity, uncertainty:t.ue_uncertainty, impact:t.ue_impact,
        multi:t.ue_multi, urgency:t.ue_urgency
      });
      const task = await client.query(`INSERT INTO planning_tasks(employee_id,month,title,planned_hours,
        unplanned,comment,active,employee_table_migrated,ue_coefficient,ue_value,
        ue_complexity,ue_uncertainty,ue_impact,ue_multi,ue_urgency)
        VALUES($1,$2,$3,$4,FALSE,$5,TRUE,TRUE,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [t.employee_id,month,t.title,t.planned_hours,t.comment,ue.coefficient,ue.value,
          ue.rating.complexity,ue.rating.uncertainty,ue.rating.impact,ue.rating.multi,ue.rating.urgency]);
      await client.query(`UPDATE planning_template_runs SET task_id=$1 WHERE template_id=$2 AND month=$3`,
        [task.rows[0].id,t.id,month]);
      generated++;
    }
    await client.query('COMMIT');
    return { month, generated };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}

function mountTemplates(app, pool, wrap, admin) {
  app.get('/api/admin/planning_templates',admin,wrap(async (req,res) => {
    res.json((await pool.query(`SELECT *,to_char(start_month,'YYYY-MM') AS start_month
      FROM planning_templates ORDER BY active DESC,id`)).rows);
  }));
  const save = wrap(async (req,res) => {
    const b=req.body || {}, title=String(b.title || '').trim(), employeeId=Number(b.employee_id);
    const hours=Number(b.planned_hours), month=String(b.start_month || '').slice(0,7)+'-01';
    if (!title || !employeeId || !Number.isFinite(hours) || hours<=0 || !UE.validDate(month))
      return res.status(400).json({error:'Укажите название, сотрудника, положительные часы и первый месяц'});
    const emp=await pool.query('SELECT id FROM employees WHERE id=$1',[employeeId]);
    if (!emp.rows.length) return res.status(400).json({error:'Сотрудник отсутствует в справочнике'});
    const r=UE.normalize({complexity:b.ue_complexity,uncertainty:b.ue_uncertainty,
      impact:b.ue_impact,multi:b.ue_multi,urgency:b.ue_urgency});
    const values=[employeeId,title,hours,month,String(b.comment || '').trim(),b.active !== false,
      r.complexity,r.uncertainty,r.impact,r.multi,r.urgency];
    const result=req.params.id ? await pool.query(`UPDATE planning_templates SET employee_id=$1,title=$2,
      planned_hours=$3,start_month=$4,comment=$5,active=$6,ue_complexity=$7,ue_uncertainty=$8,
      ue_impact=$9,ue_multi=$10,ue_urgency=$11,updated_at=now() WHERE id=$12 RETURNING *`,[...values,Number(req.params.id)])
      : await pool.query(`INSERT INTO planning_templates(employee_id,title,planned_hours,start_month,comment,active,
        ue_complexity,ue_uncertainty,ue_impact,ue_multi,ue_urgency)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,values);
    if (!result.rows.length) return res.status(404).json({error:'Шаблон не найден'});
    // Generation runs through the scheduler, after this save is committed.
    res.status(req.params.id ? 200 : 201).json(result.rows[0]);
  });
  app.post('/api/admin/planning_templates',admin,save);
  app.put('/api/admin/planning_templates/:id',admin,save);
  app.delete('/api/admin/planning_templates/:id',admin,wrap(async(req,res)=>{
    const r=await pool.query('UPDATE planning_templates SET active=FALSE,updated_at=now() WHERE id=$1 RETURNING id',[Number(req.params.id)]);
    if(!r.rows.length) return res.status(404).json({error:'Шаблон не найден'});
    res.json({ok:true});
  }));
}
module.exports={generateCurrentMonth,mountTemplates};
