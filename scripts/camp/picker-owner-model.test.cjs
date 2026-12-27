const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
test('production Camp owner picker persists the exact selection before a prompt and respects scope guards',()=>{
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'camp-owner-picker-'));
 try{
  const binary=path.join(scratch,'owner-picker'),source=path.join(__dirname,'picker-owner-model.rs');
  const built=cp.spawnSync('rustc',['--edition','2024',source,'-o',binary],{encoding:'utf8'});assert.equal(built.status,0,built.stderr);
  const ran=cp.spawnSync(binary,[],{encoding:'utf8'});assert.equal(ran.status,0,ran.stderr);assert.match(ran.stdout,/PASS production owner persistence/);
 }finally{fs.rmSync(scratch,{recursive:true,force:true})}
});
