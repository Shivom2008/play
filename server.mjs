import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,statSync,createReadStream} from 'node:fs';
import {createHandler} from './lib/handler.mjs';
import {closeDatabase} from './lib/db.mjs';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'public'),handler=createHandler();
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.webp':'image/webp','.png':'image/png','.ico':'image/x-icon'};
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),p=u.pathname;if(p.startsWith('/api/'))return handler(req,res);
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end()}
 let f;try{f=path.resolve(root,'.'+decodeURIComponent(p==='/'?'/index.html':p==='/admin'||p==='/admin/'?'/admin.html':p))}catch{res.writeHead(400);return res.end()}
 if(!f.startsWith(root+path.sep)||!existsSync(f)||!statSync(f).isFile()||!mime[path.extname(f)]){res.writeHead(404);return res.end('Not found')}
 res.setHeader('Content-Type',mime[path.extname(f)]);res.setHeader('Cache-Control','no-cache');if(req.method==='HEAD')return res.end();createReadStream(f).pipe(res);
});
server.listen(Number(process.env.PORT||3000),process.env.BIND_HOST||'127.0.0.1',()=>console.log('PlayCircuit server running on port '+(process.env.PORT||3000)));
process.on('SIGINT',()=>server.close(async()=>{await closeDatabase();process.exit(0)}));
