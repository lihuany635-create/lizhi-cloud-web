// Build-only; never uploads, pushes to Sites, changes settings or publishes.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../finance/sites/us-portfolio-candidate/',import.meta.url));
const dest=process.argv[2];if(!dest||!path.isAbsolute(dest))throw Error('Supply an absolute empty output directory');
try{if((await fs.readdir(dest)).length)throw Error('Output must be empty')}catch(e){if(e.code!=='ENOENT')throw e;}
await fs.mkdir(path.join(dest,'server'),{recursive:true});await fs.mkdir(path.join(dest,'.openai'),{recursive:true});
await fs.copyFile(path.join(source,'worker.mjs'),path.join(dest,'server/index.js'));
await fs.copyFile(path.join(source,'hosting.json'),path.join(dest,'.openai/hosting.json'));
console.log('Built original private Site candidate; not uploaded or published.');
