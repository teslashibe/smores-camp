import { test, expect } from "bun:test"
import { createRosterBridge } from "../../bundled/camp-leader/roster"
function fixture() {
 const scope="synthetic-scope",stored=new Map<string,any>()
 const root:any={id:"root",agent:"camp-leader",metadata:{campLeader:true,campScope:scope}}
 let handlers:any,emit:any=async()=>{},disposed=false
 const ctx:any={storage:{get:async(key:string)=>stored.get(key),set:async(key:string,value:any)=>{stored.set(key,value)}},session:{get:async()=>root},rpc:{register:async(_definition:any,value:any)=>{handlers=value;return{events:{emit:async(_name:string,event:any)=>emit(event)},dispose:async()=>{disposed=true}}}}}
 const roster={scope,available:true,revision:1,members:[]}
 return{ctx,root,roster,scope,handlers:()=>handlers,emit:(fn:any)=>emit=fn,disposed:()=>disposed}
}
test("fresh callback resolves while the roster request is suspended",async()=>{
 const f=fixture(),bridge=await createRosterBridge(f.ctx);await f.handlers().bind({scope:f.scope,rootSessionID:"root"})
 f.emit((event:any)=>{queueMicrotask(()=>f.handlers().publish({...event,roster:f.roster}));return Promise.resolve()})
 expect(await bridge.read("root")).toEqual(f.roster);await bridge.dispose()
})
test("a valid callback cannot return a roster after the root agent changes",async()=>{
 const f=fixture(),bridge=await createRosterBridge(f.ctx);await f.handlers().bind({scope:f.scope,rootSessionID:"root"})
 f.emit(async(event:any)=>{expect(await f.handlers().publish({...event,roster:f.roster})).toEqual({ok:true});f.root.agent="build"})
 expect((await bridge.read("root")).available).toBe(false);await bridge.dispose()
})
test("a reply resolved before a scope rebind stays unavailable to the old request",async()=>{
 const f=fixture(),bridge=await createRosterBridge(f.ctx);await f.handlers().bind({scope:f.scope,rootSessionID:"root"})
 f.emit(async(event:any)=>{await f.handlers().publish({...event,roster:f.roster});f.root.metadata.campScope="new-scope";await f.handlers().bind({scope:"new-scope",rootSessionID:"root"})})
 expect((await bridge.read("root")).available).toBe(false);await bridge.dispose()
})
test("foreign roots, scopes and request IDs cannot satisfy the callback",async()=>{
 const f=fixture(),bridge=await createRosterBridge(f.ctx);await f.handlers().bind({scope:f.scope,rootSessionID:"root"})
 f.emit(async(event:any)=>{
  expect(await f.handlers().publish({...event,requestID:"another",roster:f.roster})).toEqual({ok:false})
  expect(await f.handlers().publish({...event,scope:"foreign",roster:{...f.roster,scope:"foreign"}})).toEqual({ok:false})
  expect(await f.handlers().publish({...event,rootSessionID:"another-root",roster:f.roster})).toEqual({ok:false})
  await f.handlers().publish({...event,roster:f.roster})
 })
 expect(await bridge.read("root")).toEqual(f.roster);await bridge.dispose()
})
test("unload fences resolved callbacks and releases requests without cached fallback",async()=>{
 const f=fixture(),bridge=await createRosterBridge(f.ctx);await f.handlers().bind({scope:f.scope,rootSessionID:"root"})
 f.emit(async(event:any)=>{await f.handlers().publish({...event,roster:f.roster});await bridge.dispose()})
 expect((await bridge.read("root")).available).toBe(false);expect(f.disposed()).toBe(true);expect(await bridge.binding("root")).toBeUndefined()
 expect(await f.handlers().bind({scope:f.scope,rootSessionID:"root"})).toEqual({ok:false})
})
