// The Pages preview and desktop checkout share the same byte-exact WebPs.
// Expand once before local checks/launch. No network or dependencies needed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..');
for(const [source,destination,total] of [['classic','model-sprites',105],['v2','model-sprites-v2',555]]){
 const input=path.join(root,'packs',source),out=path.join(root,'assets',destination);
 const entries=Object.entries(JSON.parse(fs.readFileSync(path.join(input,'index.json'))));
 if(entries.length!==total)throw Error('Missing sprite records');
 fs.mkdirSync(out,{recursive:true});
 const packs=new Map();
 for(const [file,[name,offset,size]] of entries){
   if(!/^[a-z0-9-]+\.webp$/.test(file)||!/^[a-z0-9-]+\.bin$/.test(name))throw Error('Unexpected file name');
   if(!packs.has(name))packs.set(name,fs.readFileSync(path.join(input,name)));
   const bytes=packs.get(name).subarray(offset,offset+size);
   if(bytes.length!==size||bytes.toString('ascii',8,12)!=='WEBP')throw Error(file);
   if(source==='v2'&&crypto.createHash('sha256').update(bytes).digest('hex')!==require('../art/p21-p22-manifest.json').frames[file].sha256)throw Error('Bad checksum for '+file);
   const target=path.join(out,file);
   if(!fs.existsSync(target)||!fs.readFileSync(target).equals(bytes))fs.writeFileSync(target,bytes);
 }
}
