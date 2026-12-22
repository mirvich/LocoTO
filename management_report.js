'use strict';
const PDFDocument=require('pdfkit');
const path=require('path');
const {getStats}=require('./stats_integration');
const {accidentSQL}=require('./rail_stats');
const n=v=>Number(v || 0).toLocaleString('ru-RU',{maximumFractionDigits:2});
const date=v=>String(v).slice(0,10).split('-').reverse().join('.');
const compact=(v,max=160)=>{const s=String(v || '').replace(/\s+/g,' ').trim();return s.length>max?s.slice(0,max-1)+'…':s;};

function renderReport(data,fullServices=0) {
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margins:{top:36,bottom:36,left:40,right:40},bufferPages:true,
      info:{Title:'LocoTO — общий отчёт ЖД и автомобилей',Author:'Шоу-макет «Золотое кольцо»'}});
    const buffers=[];doc.on('data',b=>buffers.push(b));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(buffers)));
    doc.registerFont('Body',path.join(__dirname,'assets/fonts/DejaVuSans.ttf'));
    doc.registerFont('Bold',path.join(__dirname,'assets/fonts/DejaVuSans-Bold.ttf'));
    const W=515,blue='#16344b',muted='#566774';
    const text=(str,opts={})=>doc.font('Body').fontSize(9).fillColor(blue).text(str,{width:W,lineGap:2,...opts});
    function section(title){doc.moveDown(.7);doc.font('Bold').fontSize(13).fillColor(blue).text(title);doc.moveDown(.35);}
    function line(label,value){doc.font('Bold').fontSize(9).fillColor(blue).text(label+': ',{continued:true});doc.font('Body').text(value,{width:W,lineGap:2});}
    function list(items,format,max=3){return items?.length?items.slice(0,max).map(format).join('; '):'нет записей за период';}
    const r=data.railway,c=data.automobiles;
    doc.font('Bold').fontSize(10).fillColor(muted).text('ШОУ-МАКЕТ «ЗОЛОТОЕ КОЛЬЦО»');
    doc.moveDown(.35);doc.fontSize(22).fillColor(blue).text('Отчёт по технике');
    doc.moveDown(.15);text(`Железная дорога и Car System • ${date(data.period.dateFrom)} — ${date(data.period.dateTo)}`,{fontSize:11});
    doc.moveDown(.4);text('Сформирован '+new Date(data.generated_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})+' (МСК)',{fontSize:8,fillColor:muted});
    doc.moveDown(.65);
    const y=doc.y;
    doc.roundedRect(40,y,W,56,7).fill('#edf3f6');
    const metrics=[['Записей',Number(r.counts.records || 0)+Number(c.counts.records || 0)],['Аварий',Number(r.counts.accidents || 0)+Number(c.counts.accidents || 0)],['ТО и других работ',Number(r.counts.services || 0)+Number(c.counts.services || 0)]];
    metrics.forEach(([label,value],i)=>{
      doc.font('Bold').fontSize(20).fillColor(blue).text(n(value),54+i*169,y+8,{width:150});
      doc.font('Body').fontSize(8).text(label,54+i*169,y+35,{width:150});
    });doc.x=40;doc.y=y+62;
    function fleet(f){return `на макете ${n(f.on_layout)}, в ремонте / на проверке ${n(f.on_maintenance)}, в запасе ${n(f.reserve)}, прочее ${n(f.other)}`;}
    function block(title,d,vehicles,isRail){
      section(title);
      line('Работы за период',`${n(d.counts.services)}; аварии: ${n(d.counts.accidents)}${isRail?`; из работ отмечены полным ТО: ${n(fullServices)}`:''}.`);
      line('Техника сейчас',fleet(d.fleet)+'.');
      line('Частые аварии',list(d.accident_types,x=>`${compact(x.type,100)} (${n(x.count)})`)+'.');
      if(isRail)line('Участки аварий',list(d.accident_blocks,x=>`${compact(x.section,30)}, ${compact(x.block,45)} (${n(x.count)})`,2)+'.');
      const involved=vehicles.filter(x=>Number(x.accidents)>0);
      line('Повторяемость по технике',list(involved,x=>`${compact(x.number,35)} — ${n(x.accidents)} аварий`,3)+'.');
      line('Расход запчастей',list(d.used_parts,x=>`${compact(x.article,30)} ${compact(x.name,55)} — ${n(x.quantity)} ${compact(x.unit || 'шт',10)}`,3)+'.');
    }
    block('01  Железная дорога',r,r.frequent_trains,true);
    block('02  Автомобили · Car System',c,c.frequent_cars,false);
    section('Требует внимания');
    const low=data.supplies.low_stock_count;
    text(`Артикулов с остатком на минимуме или ниже: ЖД — ${n(low.rail)}, автомобили — ${n(low.cars)}.`);
    text(`Техники в ремонте / на проверке сейчас: ЖД — ${n(r.fleet.on_maintenance)}, автомобили — ${n(c.fleet.on_maintenance)}.`);
    doc.moveDown(.5);
    text('Показатели работ и аварий рассчитаны по датам записей журнала за выбранный период. Статусы техники и остатки запчастей отражают текущее состояние. Полное ТО учитывается только по явно отмеченным записям. Количество записей не равно количеству единиц техники.',{fontSize:7.5,fillColor:muted});
    const range=doc.bufferedPageRange();
    for(let i=range.start;i<range.start+range.count;i++){
      doc.switchToPage(i);
      const bottom=doc.page.margins.bottom;
      doc.page.margins.bottom=0;
      doc.font('Body').fontSize(7).fillColor(muted).text(`LocoTO • ЖД + автомобили`,40,doc.page.height-25,{width:400,lineBreak:false});
      doc.text(`${i+1} / ${range.count}`,490,doc.page.height-25,{width:65,align:'right',lineBreak:false});
      doc.page.margins.bottom=bottom;
    }
    doc.end();
  });
}
function mountReports(app,pool,wrap){
  app.get('/api/reports/combined.pdf',wrap(async(req,res)=>{
    let data;
    try{data=await getStats(pool,{period:req.query.period,dateFrom:req.query.dateFrom,dateTo:req.query.dateTo});}catch(e){
      if(/Период:|Некорректная дата|Выберите диапазон/.test(e.message))e.status=400;throw e;
    }
    const full=await pool.query(`SELECT count(*)::int AS n FROM maintenance_records r
      LEFT JOIN entry_types et ON et.id=r.entry_type_id
      WHERE r.is_full_service AND NOT ${accidentSQL()}
        AND r.performed_at BETWEEN $1::date AND $2::date`,[data.period.dateFrom,data.period.dateTo]);
    const buffer=await renderReport(data,full.rows[0].n);
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="LocoTO_${data.period.dateFrom}_${data.period.dateTo}.pdf"`);
    res.setHeader('Cache-Control','no-store');res.send(buffer);
  }));
}
module.exports={renderReport,mountReports};
