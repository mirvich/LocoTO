'use strict';
// Isolated, in-memory PostgreSQL. This module never reads DATABASE_URL or .env.
const {PGlite}=require('@electric-sql/pglite');
const BASE=`
CREATE TABLE employees(id SERIAL PRIMARY KEY,full_name TEXT NOT NULL UNIQUE,role TEXT NOT NULL DEFAULT 'worker',active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE locomotives(id SERIAL PRIMARY KEY,number TEXT NOT NULL UNIQUE,model TEXT NOT NULL DEFAULT '',section TEXT NOT NULL DEFAULT '',comment TEXT NOT NULL DEFAULT '',active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE entry_types(id SERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE statuses(id SERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE reason_categories(id SERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE actions(id SERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE parts(id SERIAL PRIMARY KEY,article TEXT NOT NULL UNIQUE,name TEXT NOT NULL DEFAULT '',unit TEXT NOT NULL DEFAULT 'шт',balance NUMERIC(12,3),min_balance NUMERIC(12,3) DEFAULT 0,active BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE maintenance_records(id SERIAL PRIMARY KEY,performed_at DATE NOT NULL,employee_id INTEGER REFERENCES employees(id),locomotive_id INTEGER REFERENCES locomotives(id),entry_type_id INTEGER REFERENCES entry_types(id),status_id INTEGER REFERENCES statuses(id),reason_category_id INTEGER REFERENCES reason_categories(id),reason TEXT NOT NULL DEFAULT '',actions_text TEXT NOT NULL DEFAULT '',block TEXT NOT NULL DEFAULT '',downtime TEXT NOT NULL DEFAULT '',comment TEXT NOT NULL DEFAULT '',source_sheet TEXT NOT NULL DEFAULT '',source_row INTEGER,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE record_actions(record_id INTEGER NOT NULL REFERENCES maintenance_records(id) ON DELETE CASCADE,action_id INTEGER NOT NULL REFERENCES actions(id),PRIMARY KEY(record_id,action_id));
CREATE TABLE record_parts(record_id INTEGER NOT NULL REFERENCES maintenance_records(id) ON DELETE CASCADE,part_id INTEGER NOT NULL REFERENCES parts(id),qty NUMERIC(12,3) NOT NULL DEFAULT 1,comment TEXT NOT NULL DEFAULT '',PRIMARY KEY(record_id,part_id));
`;
async function createPool(){
  const db=new PGlite();await db.waitReady;await db.exec(BASE);
  // A single PGlite connection is serialized like a one-connection pg pool.
  let tail=Promise.resolve();
  async function acquire(){let release;const previous=tail;tail=new Promise(r=>{release=r;});await previous;return release;}
  return {
    async query(sql,args){const unlock=await acquire();try{return await db.query(sql,args);}finally{unlock();}},
    async connect(){const unlock=await acquire();return {query:(sql,args)=>db.query(sql,args),release:unlock};},
    async end(){await tail;await db.close();}
  };
}
module.exports={createPool};
