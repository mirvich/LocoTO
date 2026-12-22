'use strict';
require('dotenv').config();
const {Pool}=require('pg');
const schema=require('./schema');
async function main() {
  const args=process.argv.slice(2);
  if(args.length!==1 || !['--check','--apply'].includes(args[0]))
    throw new Error('Использование: node migrate.js --check (только проверка) или --apply (добавление схемы).');
  if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL не указан. Используйте существующий .env сервера.');
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
  try {
    const state=args[0]==='--apply' ? await schema.apply(pool) : await schema.inspect(pool);
    console.log(JSON.stringify(state,null,2));
    if(state.problems.length) process.exitCode=1;
  } finally {await pool.end();}
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
