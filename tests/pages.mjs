import assert from 'node:assert/strict';
import {readDashboardPages} from '../src/services/dashboardPages.ts';
const rows=Array.from({length:10296},(_,id)=>({id}));
const read=async(start,rev)=>({role:'manager',revision:9,start,orderCount:rows.length,payload:{orders:rows.slice(start,start+1000)}});
assert.deepEqual((await readDashboardPages(read)).payload.orders,rows);
await assert.rejects(readDashboardPages(async i=>({...await read(i),revision:i===1000?10:9})));
await assert.rejects(readDashboardPages(async i=>({...await read(i),role:i===2000?'pic':'manager'})));
await assert.rejects(readDashboardPages(async i=>({...await read(i),payload:{orders:[]}})));
const pic={role:'pic',revision:9,payload:{orders:[rows[0]]}};
assert.equal(await readDashboardPages(async()=>pic),pic);
console.log('PASS 10,296 rows, mixed revisions, changed role, missing rows, scoped PIC');
const attempts=[];
assert.deepEqual((await readDashboardPages(async (i,rev)=>{
 attempts.push(i);
 if (i===2000 && attempts.length===3) throw Object.assign(new Error('timeout'),{code:'57014'});
 return read(i,rev);
})).payload.orders,rows);
assert.deepEqual(attempts.slice(0,5),[0,1000,2000,2000,3000]);
