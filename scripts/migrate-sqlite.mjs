import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {connectDatabase,closeDatabase} from '../lib/db.mjs';

const tables={
 accounts:['id','name','username','email','salt','password_hash','created_at'],
 bookings:['id','user_id','venue_id','venue_name','city','sport','date','slots','price_paise','status','link_id','link_url','payment_id','refund_id','refund_paise','fee_paise','created_at','expires','booking_method','price_confirmed'],
 booked_slots:['venue_id','date','slot','booking_id'],
 listing_requests:['id','user_id','details','created_at'],
 game_joins:['game_id','user_id'],
 admin_booking_actions:['id','booking_id','admin_id','action','details','created_at']
};
export async function migrateSQLite(filename,db){
 if(!existsSync(filename))throw new Error('The existing SQLite database file was not found.');
 const source=new DatabaseSync(filename,{readOnly:true});
 try{
  const sourceNames=new Set(source.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
  if(!sourceNames.has('accounts')||!sourceNames.has('bookings'))throw Error('Not a compatible PlayCircuit SQLite database.');
  return await db.tx(async t=>{
   // Do not merge over a running cloud database or overwrite accounts.
   for(const table of Object.keys(tables)){
    const n=Number((await t.one('SELECT count(*) AS n FROM playcircuit.'+table)).n);
    if(n!==0)throw Error('Cloud database already contains records. Migration stopped without changing the data.');
   }
   const counts={};
   for(const [table,columns] of Object.entries(tables)){
    const rows=sourceNames.has(table)?source.prepare('SELECT * FROM '+table).all():[];
    for(const row of rows){
     const args=columns.map(c=>{
      if(c==='booking_method'&&row[c]===undefined)return 'online';
      if(c==='price_confirmed'&&row[c]===undefined)return 1;
      return row[c]??null;
     });
     await t.exec('INSERT INTO playcircuit.'+table+'('+columns.join(',')+') VALUES ('+columns.map((_,i)=>'$'+(i+1)).join(',')+')',...args);
    }
    counts[table]=rows.length;
   }
   return counts;
  });
 }finally{source.close()}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const file=process.argv[2];if(!file||process.argv[3]!=='--confirm'){console.error('Usage: npm run migrate -- "PATH_TO_OLD_SQLITE_FILE" --confirm');process.exitCode=1}
 else try{
  const counts=await migrateSQLite(path.resolve(file),connectDatabase());
  console.log('Migration completed. Counts:',counts);
  console.log('Users must log in again with their existing password and a new email OTP.');
 }catch(e){console.error('Migration stopped. No partial import committed. Reason:',e.message?.startsWith('Cloud database')||e.message?.startsWith('The existing')||e.message?.startsWith('Not a compatible')?e.message:String(e.code||e.name));process.exitCode=1}
 finally{await closeDatabase()}
}
