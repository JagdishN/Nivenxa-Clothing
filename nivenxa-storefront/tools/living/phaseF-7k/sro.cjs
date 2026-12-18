// Repository copy (CR-10, 18 Dec 2026) of tools/phaseF-7k/sro.cjs from the report folder; the report-folder original is kept until this copy is verified.
const R=(require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/');const {Client}=require(R+'node_modules/pg');const {tlsOptions}=require(R+'scripts/lib/conn-diagnostics.cjs');const fs=require('fs');const env=process.env
;(async()=>{if(env.NIVENXA_TARGET!=='staging')throw new Error('staging only');const t=tlsOptions(env,env.SUPABASE_host);const c=new Client({host:env.SUPABASE_host,port:5432,database:'postgres',user:env.SUPABASE_user,password:env.SUPABASE_DB_PASSWORD,ssl:t.ssl});await c.connect()
try{await c.query('begin read only');await c.query("set local statement_timeout='60s'")
const sqls=fs.readFileSync(process.argv[2],'utf8').split(/^-- @@\s*/m).filter(s=>s.trim());const out={at:new Date().toISOString(),results:{}}
for(const s of sqls){const name=s.split('\n')[0].trim();const q=s.slice(s.indexOf('\n')+1);const r=(await c.query(q)).rows;out.results[name]=r;console.log('== '+name);for(const x of r)console.log(JSON.stringify(x))}
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(out,null,1))}finally{await c.query('rollback');await c.end()}})().catch(e=>{console.error('ERR',e.message);process.exit(1)})
