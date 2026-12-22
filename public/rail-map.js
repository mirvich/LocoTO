(function(root,factory){
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.LocoRailMap=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
const maps = {
  'Секция 1': '/maps/section1.png',
  'Секция 2': '/maps/section2.png',
  'Секция 3': '/maps/section3.png',
};
const dimensions = {
  'Секция 1': { w: 1280, h: 542 },
  'Секция 2': { w: 1280, h: 501 },
  'Секция 3': { w: 675, h: 825 },
};
const blocks = {
  'Секция 1': [
    {name:'Helix -> Station 4',x:733,y:13,w:105,h:16},
    {name:'Helix -> Station 3',x:923,y:13,w:105,h:16},
    {name:'Helix -> Station 2',x:1099,y:13,w:103,h:16},
    {name:'Helix -> Station 5',x:629,y:65,w:16,h:103,vertical:true},
    {name:'Helix -> Station 1',x:1255,y:100,w:17,h:103,vertical:true},
    {name:'Depot 1',x:750,y:222,w:121,h:16},
    {name:'Depot 2',x:750,y:239,w:121,h:17},
    {name:'Depot 3',x:750,y:256,w:121,h:17},
    {name:'Station 1',x:385,y:256,w:121,h:17},
    {name:'Helix 3',x:1116,y:256,w:104,h:17},
    {name:'Station -> Shadow 1',x:106,y:274,w:121,h:16},
    {name:'Station 2',x:385,y:274,w:121,h:16},
    {name:'Deadend 1',x:750,y:291,w:121,h:17},
    {name:'Helix 2',x:1116,y:291,w:105,h:17},
    {name:'Helix 1',x:1116,y:326,w:104,h:16},
    {name:'Deadend 2',x:750,y:343,w:121,h:17},
    {name:'Station 5',x:367,y:361,w:121,h:16},
    {name:'Station 6',x:367,y:378,w:121,h:17},
    {name:'Shadow st. 6',x:402,y:430,w:104,h:17},
    {name:'Station -> Shadow 2',x:71,y:448,w:121,h:16},
    {name:'Shadow st. 5',x:402,y:448,w:104,h:16},
    {name:'Shadow -> Helix 1',x:768,y:448,w:121,h:16},
    {name:'Shadow -> Helix 2',x:1029,y:448,w:121,h:16},
    {name:'Shadow st. 4',x:402,y:465,w:104,h:17},
    {name:'Shadow st. 3',x:402,y:482,w:104,h:17},
    {name:'Shadow st. 2',x:402,y:500,w:104,h:16},
    {name:'Shadow st. 1',x:402,y:517,w:104,h:17},
  ],
  'Секция 2': [
    {name:'Block 25',x:98,y:22,w:64,h:12},
    {name:'Block 23',x:227,y:22,w:64,h:12},
    {name:'Block 21',x:392,y:22,w:67,h:12},
    {name:'R station 1',x:679,y:22,w:77,h:12},
    {name:'Block 3',x:1080,y:22,w:77,h:12},
    {name:'Block 24',x:227,y:35,w:64,h:13},
    {name:'Block 22',x:381,y:35,w:78,h:13},
    {name:'R station 2',x:679,y:35,w:77,h:13},
    {name:'R station 3',x:679,y:48,w:77,h:13},
    {name:'Block 5',x:1080,y:35,w:77,h:13},
    {name:'Block 26',x:32,y:86,w:14,h:51,vertical:true},
    {name:'Block 20',x:899,y:99,w:12,h:104,vertical:true},
    {name:'Block 19',x:912,y:112,w:12,h:106,vertical:true},
    {name:'Block 8',x:951,y:112,w:12,h:77,vertical:true},
    {name:'Block 11',x:964,y:112,w:12,h:78,vertical:true},
    {name:'Block 2',x:1248,y:112,w:12,h:78,vertical:true},
    {name:'RV station 5',x:137,y:164,w:12,h:89,vertical:true},
    {name:'RV station 4',x:163,y:164,w:12,h:92,vertical:true},
    {name:'RV station 3',x:178,y:164,w:12,h:92,vertical:true},
    {name:'Light 2',x:562,y:176,w:13,h:103,vertical:true},
    {name:'Light 1',x:576,y:189,w:12,h:103,vertical:true},
    {name:'Block 14',x:615,y:188,w:12,h:91,vertical:true},
    {name:'Block 16',x:408,y:201,w:12,h:91,vertical:true},
    {name:'Block 13',x:421,y:202,w:12,h:90,vertical:true},
    {name:'Block 15',x:770,y:201,w:12,h:78,vertical:true},
    {name:'Block 6',x:1080,y:201,w:91,h:15},
    {name:'RV station 4',x:19,y:267,w:13,h:89,vertical:true},
    {name:'RV station 3',x:32,y:267,w:13,h:89,vertical:true},
    {name:'RV station 2',x:45,y:267,w:13,h:89,vertical:true},
    {name:'RV station 1',x:58,y:267,w:13,h:89,vertical:true},
    {name:'Block 9',x:951,y:267,w:12,h:89,vertical:true},
    {name:'Block 7',x:1002,y:267,w:15,h:89,vertical:true},
    {name:'Block 10',x:964,y:280,w:12,h:89,vertical:true},
    {name:'Block 1',x:1248,y:280,w:12,h:76,vertical:true},
    {name:'Y shadow 6',x:691,y:357,w:118,h:13},
    {name:'Block 28',x:318,y:370,w:12,h:78,vertical:true},
    {name:'Block 12',x:497,y:370,w:78,h:12},
    {name:'Cross block',x:641,y:333,w:92,h:14},
    {name:'Block 17',x:486,y:383,w:77,h:12},
    {name:'Block 18',x:805,y:333,w:76,h:14},
    {name:'Y shadow 5',x:704,y:370,w:104,h:13},
    {name:'Y shadow 4',x:717,y:383,w:104,h:13},
    {name:'Y station 2',x:1067,y:409,w:90,h:12},
    {name:'Y shadow 3',x:730,y:396,w:104,h:13},
    {name:'Y station 1',x:1066,y:422,w:91,h:13},
    {name:'Y shadow 2',x:743,y:409,w:104,h:13},
    {name:'Y shadow 1',x:756,y:422,w:104,h:13},
    {name:'Block 27',x:124,y:472,w:77,h:13},
  ],
  'Секция 3': [
    {name:'Shadow -> Station 2',x:116,y:14,w:132,h:18},
    {name:'Shadow -> Station 3',x:325,y:14,w:151,h:18},
    {name:'Shadow -> Station 1',x:59,y:71,w:18,h:132,vertical:true},
    {name:'Deadend 2',x:458,y:128,w:18,h:56,vertical:true},
    {name:'Deadend 1',x:363,y:185,w:18,h:56,vertical:true},
    {name:'Yard 1',x:363,y:337,w:18,h:75,vertical:true},
    {name:'Yard 2',x:401,y:337,w:18,h:75,vertical:true},
    {name:'Shadow st. 4',x:21,y:356,w:18,h:113,vertical:true},
    {name:'Shadow st. 3',x:40,y:356,w:18,h:113,vertical:true},
    {name:'Shadow st. 2',x:59,y:356,w:18,h:113,vertical:true},
    {name:'Shadow st. 1',x:78,y:356,w:18,h:113,vertical:true},
    {name:'Station 2',x:515,y:356,w:18,h:113,vertical:true},
    {name:'Station 1',x:534,y:356,w:18,h:113,vertical:true},
    {name:'Repair shop 1',x:211,y:489,w:75,h:18},
    {name:'Repair shop 2',x:211,y:508,w:75,h:18},
    {name:'Block 24',x:212,y:567,w:73,h:14},
    {name:'Deadend 1',x:401,y:660,w:18,h:75,vertical:true},
    {name:'Train wash',x:420,y:660,w:18,h:75,vertical:true},
    {name:'Station -> Shadow 2',x:135,y:793,w:132,h:18},
    {name:'Station -> Shadow 1',x:344,y:793,w:132,h:18},
  ],
};
function normalizeSection(value){
  const s=String(value || '').normalize('NFKC').trim();
  const m=s.match(/^(?:(?:секция|section|секц\.?)\s*[№#]?\s*)?([123])$/i);
  return m?'Секция '+m[1]:'';
}
function blockKey(value){
  return String(value || '').normalize('NFKC').trim().toLowerCase()
    .replace(/[–—]/g,'-').replace(/→/g,'->').replace(/\s+/g,'')
    .replace(/->|[-_](?=[a-zа-яё])|[.]/g,'');
}
function matches(name){
  const key=blockKey(name);
  return key?Object.entries(blocks).flatMap(([section,items])=>items.filter(b=>blockKey(b.name)===key).map(b=>({...b,section}))):[];
}
function resolveSection(row){
  const explicit=normalizeSection(row.accident_section);
  if(explicit)return explicit;
  const found=matches(row.block),x=row.accident_map_x,y=row.accident_map_y;
  if(x!=null && y!=null && x!=='' && y!==''){
    const positioned=found.filter(b=>Math.abs(Number(x)-b.x-b.w/2)<.06 && Math.abs(Number(y)-b.y-b.h/2)<.06);
    const sections=new Set(positioned.map(b=>b.section));
    if(sections.size===1)return [...sections][0];
  }
  const sections=new Set(found.map(b=>b.section));
  if(sections.size===1)return [...sections][0];
  const loco=String(row.locomotive_section ?? row.section ?? '').trim();
  return normalizeSection(loco)||loco||'Без секции';
}
function canonicalBlock(section,name){
  return (blocks[section] || []).find(b=>blockKey(b.name)===blockKey(name))?.name || '';
}
return {maps,dimensions,blocks,normalizeSection,blockKey,matches,resolveSection,canonicalBlock};
});
