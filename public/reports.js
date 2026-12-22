'use strict';
const $=id=>document.getElementById(id);
function shift(d,n){const v=new Date(d+'T00:00:00Z');v.setUTCDate(v.getUTCDate()+n);return v.toISOString().slice(0,10);}
function period(){const today=LocoUE.today(),p=$('reportPeriod').value;let from,to=today;if(p==='custom')return;
  if(p==='month')from=today.slice(0,7)+'-01';else if(p==='previous_month'){to=shift(today.slice(0,7)+'-01',-1);from=to.slice(0,7)+'-01';}else from=shift(today,p==='7d'?-6:-29);
  $('reportFrom').value=from;$('reportTo').value=to;}
$('reportPeriod').onchange=period;for(const id of ['reportFrom','reportTo'])$(id).onchange=()=>{$('reportPeriod').value='custom';};
$('reportForm').onsubmit=async e=>{e.preventDefault();const button=$('reportDownload');button.disabled=true;$('reportMessage').textContent='Подготовка отчёта…';try{
  const r=await fetch('/api/reports/combined.pdf?'+new URLSearchParams({dateFrom:$('reportFrom').value,dateTo:$('reportTo').value}));
  if(!r.ok){const err=await r.json();throw new Error(err.error || 'Не удалось создать PDF');}
  const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download=`LocoTO_${$('reportFrom').value}_${$('reportTo').value}.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  $('reportMessage').textContent='PDF готов. Сохраните файл и отправьте руководству.';
}catch(err){$('reportMessage').textContent=err.message;}finally{button.disabled=false;}};period();
