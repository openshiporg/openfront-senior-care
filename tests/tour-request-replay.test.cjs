const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const ts = require('typescript')
function strip(source) {
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  })
  assert.deepEqual(diagnostics, [])
  return outputText
}
function read(f){return fs.readFileSync('features/'+f,'utf8')}
function part(f,start,end){const s=read('keystone/lib/'+f+'.ts'),a=s.indexOf(start),b=end?s.indexOf(end,a+1):s.length;assert(a>=0&&b>a,f);return s.slice(a,b)}
const source=[read('keystone/lib/errors.ts'),part('db','export async function advisoryLock'),part('canonical','export function canonicalize'),part('idempotency','export const IDEMPOTENCY_KEY'),part('sales','const SETTING_VALUES','/** Staff: record an inquiry'),part('sales','const TOUR_HOLD_MINUTES','/** Public: the tour behind')].join('\n').replace(/^export /gm,'')
const load=Function('deps','const {createHash,nextReference,publicCode,createPublicToken,hashPublicToken}=deps;'+strip(source)+';return requestTour')
const key='f4e0e7c9-33d4-430f-b1c7-79e341c45ec3'
function setup(){
 let n=0
 const tour=load({createHash:require('node:crypto').createHash,nextReference:()=>++n,publicCode:kind=>kind+'-'+(++n),createPublicToken:()=> 'fixture-manage',hashPublicToken:()=> 'hash'})
 const rows=[],receipts=[],audits=[],leads=[],locks=[]
 const now=new Date('2030-07-01T12:00:00Z')
 const tx={
 $executeRaw:async(_,k)=>locks.push(k),
 commandReceipt:{findUnique:async({where})=>receipts.find(r=>r.idempotencyKey===where.idempotencyKey),create:async({data})=>receipts.push(data)},
 community:{findUnique:async()=>({id:'c',status:'active',timeZone:'America/New_York',storefront:{published:true,tourBookingEnabled:true}})},
 tourSlot:{findUnique:async()=>({id:'s',communityId:'c',startsAt:new Date(+now+3600000),capacity:3,kind:'either'})},
 tour:{count:async()=>rows.length,create:async({data})=>{const t={...data,id:'tour-'+rows.length};rows.push(t);return t},update:async()=>{}},
 contact:{create:async()=>({id:'contact'})},lead:{create:async()=>{leads.push(1);return {id:'l'}}},inquiry:{create:async()=>({id:'i'}),findUnique:async()=>({leadId:'l'})}}
 const submit=(changes={})=>tour({now,tx,audit:e=>audits.push(e)},{requestId:key,communitySlug:'community',slotId:'s',kind:'virtual',contactName:'Fixture',contactEmail:'fixture@example.invalid',notes:'private note',consentToContact:true,...changes})
 return {submit,rows,receipts,audits,leads,locks}
}
const duplicateNotice = 'This form was already submitted. Changes were not saved. Call the community to confirm the request.'
for (const [field, value] of Object.entries({
  contactName: 'Other visitor', contactEmail: 'second@example.invalid', contactPhone: '5550100',
  notes: 'Different note', consentToContact: false,
})) {
  test('same form with changed ' + field + ' gives only a generic refusal', async () => {
    const u = setup()
    const original = await u.submit()
    const before = JSON.stringify([u.rows, u.receipts, u.leads, u.audits])
    await assert.rejects(u.submit({ [field]: value }), error => {
      assert.equal(error.code, 'GUARD_FAILED')
      assert.equal(error.message, duplicateNotice)
      assert.ok(!error.message.includes(original.publicCode))
      assert.ok(!error.message.includes(original.manageToken))
      return true
    })
    assert.equal(JSON.stringify([u.rows, u.receipts, u.leads, u.audits]), before)
  })
}

test('lost response followed by same form submission',async()=>{
 const u=setup(),r=await u.submit();assert.equal(r.status,'requested');assert.equal(r.manageToken,'fixture-manage')
 await assert.rejects(u.submit(),e=>e.code==='GUARD_FAILED'&&e.message===duplicateNotice&&!e.message.includes(r.publicCode)&&!e.message.includes(r.manageToken))
 assert.equal(u.rows.length,1);assert.equal(u.leads.length,1);assert.equal(u.audits.length,2)
 assert.equal(u.receipts.length,1);assert.doesNotMatch(JSON.stringify(u.receipts),/fixture|private note|f4e0e7c9/i)
 assert.match(u.locks[0],/^command:/);assert.equal(u.locks[1],'tour_slot:s')
})
test('key cannot be rebound to another time',async()=>{const u=setup();await u.submit();await assert.rejects(u.submit({slotId:'other'}),{code:'IDEMPOTENCY_KEY_REUSED'});assert.equal(u.rows.length,1)})
test('separate parties and legacy caller',async()=>{const u=setup();await u.submit();await u.submit({requestId:'1'+key.slice(1)});await u.submit({requestId:undefined});assert.equal(u.rows.length,3)})
test('invalid form identifier refused before write',async()=>{const u=setup();await assert.rejects(u.submit({requestId:'bad'}),{code:'INVALID_INPUT'});assert.equal(u.rows.length,0)})
test('no receipt after consent refusal',async()=>{const u=setup();await assert.rejects(u.submit({consentToContact:false}),{code:'INVALID_INPUT'});assert.equal(u.receipts.length,0);await u.submit();assert.equal(u.rows.length,1)})
test('both dynamic screens supply action identifier',async()=>{
 const s=read('storefront/actions.ts'),fn=Function('mutate','revalidatePath',strip(s.slice(s.indexOf('const field'),s.indexOf('async function mutate'))+s.slice(s.indexOf('export async function requestTourAction'),s.indexOf('export async function cancelTourAction')).replace('export ',''))+';return requestTourAction')
 const form=new FormData();for(const [k,v] of Object.entries({community:'c',slotId:'s',kind:'virtual',requestId:key}))form.set(k,v)
 let payload;await fn(async(_,args)=>{payload=args.input;return {ok:false,error:'offline'}},()=>{})(null,form)
 assert.equal(payload.requestId,key)
 assert.equal(read('storefront/screens/site.tsx').match(/requestId=\{randomUUID\(\)\}/g)?.length,2)
 assert.match(read('storefront/components/TourScheduler.tsx'),/name="requestId" value=\{requestId\}/)
})
