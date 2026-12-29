// Run with PGlite installed separately: node tests/pic-bulk.mjs /path/to/pglite-module /path/to/pre-migration-functions.sql
// The second argument is a SQL export of pgd_apply_dashboard_action, pgd_write_snapshot, pgd_dashboard_access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { PGlite } = await import(process.argv[2] || '@electric-sql/pglite');
const db = new PGlite();
// PGlite builds without LZ4 use pglz; this changes compression only, not function behavior.
const localSql = s => s.replace(/SET default_toast_compression TO 'lz4'/gi, '').replace(/set default_toast_compression='lz4'/gi, '');
const q = async (sql, args = []) => (await db.query(sql,args)).rows;
const uid = { supervisor:'00000000-0000-0000-0000-000000000001', pic:'00000000-0000-0000-0000-000000000002', other:'00000000-0000-0000-0000-000000000003', outsider:'00000000-0000-0000-0000-000000000004' };
const label = (group='ADTP', assignedPicId=null)=>({category:'Size label',status:'Not ready',printerGroup:group,assignedPicId,itemCode:'TEST',qtyPrs:100});
const order=(id,qty,assignedPicId=null,group='ADTP',csReady='Y',labels=[label(group,assignedPicId)])=>({id,poNumber:'TEST-PO-'+id,soNumber:'TEST-SO-'+id,qtyPrs:qty,printedPrs:0,printerGroup:group,assignedPicId,csReady,status:'Antre',labelBreakdown:labels,urgency:'aman'});
const fixture={orders:[order('A',1000), order('B',250), order('C',100,'P2'), order('D',120,null,'RFID'), order('E',50,null,'ADTP','N'), order('F',80,null,'ADTP','Y',[label('RFID')]),order('G',150,'P1'),order('H',200)],pics:[
{id:'P1',name:'PIC Test',primaryGroup:'ADTP',dailyTargetPrs:1000,todayOutputPrs:777},
{id:'P2',name:'Other',primaryGroup:'ADTP',dailyTargetPrs:1000,todayOutputPrs:10}],
printerGroups:[{id:'ADTP',queuePrs:1800,queueDays:2,dailyCapacityPrs:1000},{id:'RFID',queuePrs:120,queueDays:1,dailyCapacityPrs:1000}],
dailyOutputs:[{isoDate:'2020-01-01',outputPrs:17,byGroup:{},byPic:{P1:777}}],materials:[{code:'keep'}],uploadHistory:[{id:'old'}],adjustments:{},holidays:[]};
const actor=async id=>q("select set_config('request.jwt.claim.sub',$1,false)",[id]);
const asActor=async id=>{await db.exec('reset role');await actor(id);await db.exec('set role authenticated');};
const admin=async()=>db.exec('reset role');
const snap=async()=>{await admin();return (await q('select revision,payload from pgd_dashboard_snapshot'))[0]};
const rpc=async(rev,items)=>(await q('select public.pgd_submit_print_batch($1,$2::jsonb) result',[rev,JSON.stringify(items)]))[0].result;
const item=(id,remaining,additional=false)=>({id,remaining,additional});
const search=async v=>(await q('select public.pgd_search_additional_print($1) result',[v]))[0].result;
const read=async()=>(await q('select pgd_dashboard_access() result'))[0].result;
let passed=0; function ok(s){passed++;console.log('PASS '+s)}
try{
await db.exec(`
create role anon; create role authenticated; create publication supabase_realtime;
create schema auth; grant usage on schema auth to authenticated,anon;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
create table public.pgd_dashboard_members(user_id uuid primary key,role text,printer_group text,pic_id text,pic_name text);
create table public.pgd_dashboard_invitations(email text,role text,printer_group text,pic_id text,pic_name text,claimed_at timestamptz,revoked_at timestamptz,expires_at timestamptz);
create table public.pgd_dashboard_snapshot(id boolean primary key,revision int,payload jsonb,updated_at timestamptz,updated_by uuid);
create table public.pgd_dashboard_audit(id bigint generated always as identity,revision int unique,action text,entity_id text,actor_id uuid,actor_email text,before_value jsonb,after_value jsonb);
alter table public.pgd_dashboard_members enable row level security;
grant select on public.pgd_dashboard_members to authenticated;
create policy own on public.pgd_dashboard_members for select to authenticated using(user_id=auth.uid());
insert into auth.users values ('${uid.supervisor}','supervisor@example.invalid',now()),('${uid.pic}','pic@example.invalid',now()),('${uid.other}','other@example.invalid',now()),('${uid.outsider}','outsider@example.invalid',now());
insert into public.pgd_dashboard_members values ('${uid.supervisor}','supervisor','ADTP',null,null),('${uid.pic}','pic','ADTP','P1','PIC Test'),('${uid.other}','pic','ADTP','P2','Other');
`);
await db.exec(localSql(fs.readFileSync(process.argv[3],'utf8')));
await q('insert into pgd_dashboard_snapshot values(true,9,$1::jsonb,now(),null)',[JSON.stringify(fixture)]);
await db.exec('begin;'+localSql(fs.readFileSync(new URL('../supabase/migrations/20261228223500_pgd_pic_bulk_realtime.sql',import.meta.url),'utf8'))+'commit;');
await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261229000800_pgd_fast_pic_access.sql',import.meta.url),'utf8'));
await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261229000900_pgd_bulk_single_scan.sql',import.meta.url),'utf8'));
assert.deepEqual((await snap()).payload, fixture);ok('migration does not modify existing payload');
await asActor(uid.supervisor);
assert.equal((await q('select revision from pgd_dashboard_revision'))[0].revision,9);
const assigned={...fixture.orders[0],assignedPicId:'P1',labelBreakdown:[label('ADTP','P1')]};
assert.equal((await q("select pgd_apply_dashboard_action(9,$1::jsonb,'pic_assigned','A') r",[JSON.stringify({entity:assigned})]))[0].r,10);
assert.equal((await q('select revision from pgd_dashboard_revision'))[0].revision,10);ok('supervisor assignment + revision signal');
await assert.rejects(search('TEST-PO-B'),/Hanya akun PIC/);await assert.rejects(rpc(10,[item('A',1000)]),/Hanya akun PIC/);ok('supervisor cannot submit PIC-only RPC');
await asActor(uid.pic);
assert.equal((await read()).payload.pics[0].todayOutputPrs,0);
assert.equal((await read()).payload.orders.some(o=>o.id==='B'),false);
assert.deepEqual((await search('TEST-SO-B')).map(r=>r.id),['B']);
assert.deepEqual((await search('TEST-PO-B')).map(r=>r.id),['B']);
ok('current-date output reset, exact PO/SO search of eligible unassigned data only');
for (const id of ['C','D','E','F']) assert.deepEqual(await search('TEST-PO-'+id),[]);
ok('other PIC, printer group, CS block and multi-group label excluded from search');
await assert.rejects(rpc(9,[item('A',1000)]),/Data sudah berubah/);
await assert.rejects(rpc(10,[item('A',1000),item('B',250,true),item('C',100,true)]),/tidak dapat dicetak/);
await assert.rejects(rpc(10,[item('A',1000),item('A',1000)]),/duplikat/);
await assert.rejects(rpc(10,[item('B',251,true)]),/quantity telah berubah/);
await assert.rejects(rpc(10,[item('B',250)]),/tidak dapat dicetak/);
assert.equal((await q('select revision from pgd_dashboard_revision'))[0].revision,10);
ok('stale revision, invalid mixed batch, duplicate, quantity tampering, unassigned without flag rejected atomically');
const result=await rpc(10,[item('A',1000),item('B',250,true)]);
assert.deepEqual(result,{revision:11,completed:2,additional:1,outputPrs:1250});
let s=await snap();const date=(await q("select to_char(timezone('Asia/Jakarta',now()),'YYYY-MM-DD') as day_key"))[0].day_key;
const today=s.payload.dailyOutputs.find(d=>d.isoDate===date);
assert.equal(today.byPic.P1,1250);assert.equal(today.byGroup.ADTP,1250);assert.equal(today.outputPrs,1250);
assert.equal(s.payload.pics[0].todayOutputPrs,1250);assert.equal(s.payload.pics[0].todayOutputPrs/s.payload.pics[0].dailyTargetPrs*100,125);
assert.equal(s.payload.orders[0].status,'Selesai');assert.equal(s.payload.orders[1].assignedPicId,'P1');assert.equal(s.payload.orders[1].labelBreakdown[0].status,'Printed');
assert.equal(s.payload.printerGroups[0].queuePrs,550);assert.equal(s.payload.printerGroups[1].queuePrs,120);
assert.deepEqual(s.payload.dailyOutputs[0],fixture.dailyOutputs[0]);assert.deepEqual(s.payload.materials,fixture.materials);assert.deepEqual(s.payload.uploadHistory,fixture.uploadHistory);
ok('atomic bulk 1000 + additional 250, 125% achievement, correct queue and historical data preserved');
const audit=await q('select revision,action,entity_id from pgd_dashboard_audit order by revision,entity_id');
assert.deepEqual(audit.map(a=>a.action),['pic_assigned','bulk_print','additional_print']);assert.deepEqual(audit.map(a=>a.revision),[10,11,11]);ok('audit row per order in one revision');
await asActor(uid.pic);assert.equal((await read()).payload.pics[0].todayOutputPrs,1250);assert.equal((await q('select revision from pgd_dashboard_revision'))[0].revision,11);
await assert.rejects(rpc(11,[item('A',1000)]),/tidak dapat dicetak/);assert.deepEqual(await search('TEST-PO-B'),[]);
ok('canonical read updated and re-submit cannot double count');
const g=fixture.orders.find(o=>o.id==='G');const partial={...g,printedPrs:50,status:'Proses Cetak'};
assert.equal((await q("select pgd_apply_dashboard_action(11,$1::jsonb,'print_progress','G') r",[JSON.stringify({entity:partial})]))[0].r,12);
assert.equal((await read()).payload.pics[0].todayOutputPrs,1300);
assert.equal((await rpc(12,[item('G',100)])).outputPrs,100);
assert.equal((await read()).payload.pics[0].todayOutputPrs,1400);ok('legacy partial print then bulk credits only remaining quantity');
await asActor(uid.other);assert.equal((await read()).payload.pics[0].todayOutputPrs,0);await assert.rejects(rpc(13,[item('A',1000)]));ok('other PIC sees own totals only');
await asActor(uid.outsider);assert.deepEqual(await q('select revision from pgd_dashboard_revision'),[]);await assert.rejects(search('TEST-PO-H'));await assert.rejects(rpc(13,[item('H',200,true)]));ok('non-member cannot read signal, search, submit');
await admin();await db.exec('set role anon');await assert.rejects(q('select revision from pgd_dashboard_revision'));await assert.rejects(search('TEST-PO-H'));ok('anonymous denied');
await admin();
const beforeLarge=await snap();
const filler=Array.from({length:10200},(_,i)=>({...order('FILL-'+i,1,'P2'),notes:'x'.repeat(1000)}));
const fifty=Array.from({length:50},(_,i)=>order('BULK-'+i,2,'P1'));
await q('update pgd_dashboard_snapshot set payload=$1::jsonb,revision=14 where id',[JSON.stringify({...beforeLarge.payload,orders:[...beforeLarge.payload.orders,...filler,...fifty]})]);
await asActor(uid.pic);
await assert.rejects(rpc(14,Array.from({length:51},(_,i)=>item('BULK-'+i,2))),/1 sampai 50/);
const started=Date.now();
assert.deepEqual(await rpc(14,fifty.map(o=>item(o.id,2))),{revision:15,completed:50,additional:0,outputPrs:100});
console.log('50-order batch local duration ms',Date.now()-started);
const large=await snap();
assert.equal(large.payload.orders.length,fixture.orders.length+10250);
assert.deepEqual(large.payload.orders.find(o=>o.id==='FILL-9999'),filler[9999]);
assert.equal(large.payload.orders.filter(o=>o.id.startsWith('BULK-')&&o.status==='Selesai').length,50);
assert.equal((await q("select count(*)::int n from pgd_dashboard_audit where revision=15"))[0].n,50);
ok('50-order batch with 10k+ tracking rows, unchanged nonselected records and 50 audit rows');
console.log('TOTAL',passed,'checks passed');
}catch(error){console.error(error.message,error.where,error.detail,error.stack);process.exitCode=1}finally{await db.close()}
