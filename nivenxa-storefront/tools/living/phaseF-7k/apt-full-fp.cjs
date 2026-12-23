// Repository copy (CR-10, 18 Dec 2026) of tools/phaseF-7k/apt-full-fp.cjs from the report folder; the report-folder original is kept until this copy is verified.
// READ-ONLY per-apartment fingerprint over EVERY public table that has an apartment_id column (plus the living_apartments row itself).
// Staging: run through the staging launcher (NIVENXA_TARGET=staging, verified TLS). Local: LOCAL_DB=<name> (port 54331, trust auth).
// Usage: node apt-full-fp.cjs <out.json> [apartment ...]   (default: A and B). Prints per-apartment totals and a hash; writes per-table detail.
const R=(require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/');const fs=require('fs'),cr=require('crypto');const {Client}=require(R+'node_modules/pg');const env=process.env
const APTS=process.argv.slice(3).length?process.argv.slice(3):['a0000000-0000-0000-0000-00000000000a','b0000000-0000-0000-0000-00000000000b']
;(async()=>{let c
 if(env.LOCAL_DB){c=new Client({connectionString:'postgres://postgres@localhost:54331/'+env.LOCAL_DB})}
 else{if(env.NIVENXA_TARGET!=='staging')throw new Error('staging only (or LOCAL_DB)');const {tlsOptions}=require(R+'scripts/lib/conn-diagnostics.cjs');const t=tlsOptions(env,env.SUPABASE_host);if(t.ssl?.rejectUnauthorized!==true)throw new Error('tls not verified')
  c=new Client({host:env.SUPABASE_host,port:5432,database:'postgres',user:env.SUPABASE_user,password:env.SUPABASE_DB_PASSWORD,ssl:t.ssl,application_name:'nivenxa-apt-fp-readonly'})}
 await c.connect();const o={at:new Date().toISOString(),target:env.LOCAL_DB?'local:'+env.LOCAL_DB:'staging',method:'md5 of to_jsonb rows ordered collate C',apartments:{}}
 try{await c.query('begin read only');await c.query("set local timezone='UTC'")
  const tabs=(await c.query(`select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='apartment_id' and not a.attisdropped) order by 1`)).rows.map(r=>r.relname)
  for(const ap of APTS){const per={};let rows=0
   const self=(await c.query(`select md5(to_jsonb(a)::text) h from public.living_apartments a where id=$1`,[ap])).rows[0];per['living_apartments(self)']={n:self?1:0,h:self?self.h:null}
   for(const t of tabs){const r=(await c.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by to_jsonb(x)::text collate "C"),'')) h from public.${t} x where apartment_id=$1`,[ap])).rows[0];if(r.n>0){per[t]={n:r.n,h:r.h};rows+=r.n}}
   const all=cr.createHash('sha256').update(JSON.stringify(Object.keys(per).sort().map(k=>[k,per[k]]))).digest('hex')
   o.apartments[ap]={tables_with_rows:Object.keys(per).length,rows,sha256:all,tables:per};console.log(ap.slice(0,8),'tables',Object.keys(per).length,'rows',rows,'sha256',all.slice(0,16))}
  await c.query('rollback')}finally{await c.end()}
 fs.writeFileSync(process.argv[2],JSON.stringify(o,null,1))})().catch(e=>{console.error('ERR',e.message);process.exit(1)})
