import postgres from 'postgres';

// Single small pool per warm runtime. Supabase shared transaction pooler does
// not support session-prepared statements. Keep credentials on the server.
let sql;
export function connectDatabase(env=process.env){
 if(!env.DATABASE_URL)throw new Error('DATABASE_URL is missing.');
 if(!sql)sql=postgres(env.DATABASE_URL,{max:1,prepare:false,ssl:'require',connect_timeout:10,idle_timeout:20});
 return adapter(sql);
}
function adapter(client){
 return {
  async many(query,...args){return Array.from(await client.unsafe(query,args))},
  async one(query,...args){return (await client.unsafe(query,args))[0]??null},
  async exec(query,...args){const result=await client.unsafe(query,args);return {count:result.count}},
  async tx(fn){return client.begin(async tx=>fn(adapter(tx)))}
 };
}
export async function closeDatabase(){if(sql){await sql.end({timeout:5});sql=undefined}}
