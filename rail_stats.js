'use strict';
const RailMap=require('./public/rail-map');
const RailLayout=require('./public/rail-layout');
// Coordinates were written only by the accident form in earlier builds.
// Infer their kind on read; never rewrite historical records or dictionary rows.
function accidentSQL(r='r',et='et'){
  return `(lower(btrim(COALESCE(${et}.name,'')))='авария' OR
    (${r}.entry_type_id IS NULL AND ${r}.accident_map_x IS NOT NULL AND ${r}.accident_map_y IS NOT NULL))`;
}
function sectionKey(s){return RailMap.normalizeSection(s)||String(s || '').trim()||'Без секции';}
function addGroup(groups,section,block,count){
  const label=RailLayout.blockByName(section,block)?.name || RailMap.canonicalBlock(section,block) ||
    String(block || '').trim() || 'Место не указано';
  const key=section+'|'+RailMap.blockKey(label);
  const old=groups.get(key);
  if(old)old.records_count+=count;
  else groups.set(key,{section,block:label,records_count:count});
}
function sorted(groups){return [...groups.values()].sort((a,b)=>a.section.localeCompare(b.section,'ru')||b.records_count-a.records_count||a.block.localeCompare(b.block,'ru'));}
async function getRailStats(pool,query={}){
  const where=[],args=[];
  const add=v=>{args.push(v);return '$'+args.length;};
  if(query.dateFrom)where.push('r.performed_at >= '+add(query.dateFrom)+'::date');
  if(query.dateTo)where.push('r.performed_at <= '+add(query.dateTo)+'::date');
  // Aggregate equivalent rows in PostgreSQL before resolving the map location.
  const groups=(await pool.query(`SELECT r.entry_type_id,et.name AS entry_type,st.name AS status,
    r.accident_type_id,r.accident_section,r.rail_turnout_id,l.section AS locomotive_section,
    r.block,r.accident_map_x,r.accident_map_y,${accidentSQL()} AS is_accident,count(*)::int AS records_count
    FROM maintenance_records r LEFT JOIN locomotives l ON l.id=r.locomotive_id
    LEFT JOIN entry_types et ON et.id=r.entry_type_id LEFT JOIN statuses st ON st.id=r.status_id
    ${where.length?'WHERE '+where.join(' AND '):''}
    GROUP BY r.entry_type_id,et.name,st.name,r.accident_type_id,r.accident_section,r.rail_turnout_id,l.section,
      r.block,r.accident_map_x,r.accident_map_y`,args)).rows;
  let requestedType='';
  if(query.entryTypeId)requestedType=(await pool.query('SELECT name FROM entry_types WHERE id=$1',[Number(query.entryTypeId)])).rows[0]?.name?.trim().toLowerCase() || '';
  const totals={total_records:0,services:0,accidents:0,attention:0};
  const places=new Map(),mapPlaces=new Map(),flat=new Map(),points=new Map(),turnouts=new Map();
  const attention=new Set(['В ремонте','Требует проверки','Снять с эксплуатации','Наблюдать','Снят с линии','Вышел из строя','Передан в ремонт','Ожидает запчасти']);
  for(const row of groups){
    const turnout=RailLayout.turnout(row.rail_turnout_id);
    let section=turnout?.section || RailMap.resolveSection(row);
    if(section==='Без секции' && row.is_accident && row.block) {
      const matches=RailLayout.sections.filter(candidate=>RailLayout.blockByName(candidate,row.block));
      if(matches.length===1)section=matches[0];
    }
    const count=Number(row.records_count);
    if(query.section && section!==sectionKey(query.section))continue;
    if(query.accidentTypeId && Number(row.accident_type_id)!==Number(query.accidentTypeId))continue;
    const typeMatches=!query.entryTypeId || Number(row.entry_type_id)===Number(query.entryTypeId) ||
      (requestedType==='авария' && row.is_accident);
    if(typeMatches){
      totals.total_records+=count;
      totals[row.is_accident?'accidents':'services']+=count;
      if(attention.has(row.status))totals.attention+=count;
      if(String(row.block || '').trim())flat.set(row.block,(flat.get(row.block)||0)+count);
      if(row.is_accident)addGroup(places,section,row.block || (turnout ? 'Стрелка '+turnout.name : ''),count);
    }
    if(!row.is_accident || !typeMatches)continue;
    if(query.mapSection && section!==sectionKey(query.mapSection))continue;
    if(query.mapAccidentTypeId && Number(row.accident_type_id)!==Number(query.mapAccidentTypeId))continue;
    if(turnout)turnouts.set(turnout.id,(turnouts.get(turnout.id)||0)+count);
    if(!turnout || row.block)addGroup(mapPlaces,section,row.block,count);
    const dim=RailMap.dimensions[section],x=Number(row.accident_map_x),y=Number(row.accident_map_y);
    if(dim && !RailLayout.blockByName(section,row.block) && row.accident_map_x!=null && row.accident_map_y!=null &&
      Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0&&x<=dim.w&&y<=dim.h){
      const key=section+'|'+row.block+'|'+x+'|'+y,old=points.get(key);
      if(old)old.records_count+=count;
      else points.set(key,{section,block:row.block||'Место не указано',x,y,records_count:count});
    }
  }
  return {totals,blocks:[...flat].map(([block,records_count])=>({block,records_count})).sort((a,b)=>b.records_count-a.records_count).slice(0,15),
    blocksBySection:sorted(places),mapBlocksBySection:sorted(mapPlaces),mapPoints:[...points.values()],
    mapTurnouts:[...turnouts].map(([id,records_count])=>({id,records_count}))};
}
module.exports={accidentSQL,getRailStats};
