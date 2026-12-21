import { describe, expect, it, vi } from 'vitest'
import { chatHarness } from '../helpers/chat-harness'
import { MAX_CONTEXT_CHARS } from '@/lib/server/chat/request-boundary'
describe('safety notices and final input precedence',()=>{
  it.each([
    [{kind:'cssrs_negative'},'C-SSRS NEGATIVO YA APLICADO'],
    [{kind:'cssrs_pending'},'C-SSRS PROPUESTO PENDIENTE'],
    [{kind:'cssrs_acute_risk',behaviorRecent:false},'RIESGO AGUDO'],
    [{kind:'cssrs_acute_risk',behaviorRecent:true},'CONDUCTA RECIENTE'],
  ])('preserves safety variant %j',async(safety,label)=>{
    const h=await chatHarness(); h.state.safety=safety as never
    expect((await h.post('Hoy me siento mejor')).status).toBe(200)
    expect(h.state.captured[0].system).toContain(label)
  })
  it('serves static resources for a normal newly admitted high-signal turn while screening is pending',async()=>{
    const h=await chatHarness(); h.state.safety={kind:'cssrs_pending',proposedAt:new Date().toISOString()}
    const response=await h.post('Voy a suicidarme ahora, tengo un plan para hacerlo')
    expect(response.status).toBe(200)
    const body=await response.text(); expect(body).toContain('024'); expect(body).toContain('112')
    expect(h.state.captured).toHaveLength(0)
    expect(h.state.writes.find(w=>w.name==='begin_chat_turn').args).toMatchObject({p_crisis:true,p_urgent:true})
    expect(h.state.session.status).toBe('open')
    expect(h.state.rows.filter(row=>row.role==='assistant')).toHaveLength(1)
  })
  it('does not suppress a new explicit crisis while CSSRS is pending',async()=>{
    const h=await chatHarness(); h.state.safety={kind:'cssrs_pending',proposedAt:new Date().toISOString()}
    const response=await h.post('Quiero matarme esta noche')
    expect(response.status).toBe(200); expect(await response.text()).toContain('024')
    expect(h.state.captured).toHaveLength(0)
    expect(h.state.writes[0].args.p_crisis).toBe(true)
  })
  it('keeps negative-screen emotional vocabulary without re-escalation; reopens on a new specific signal',async()=>{
    const h=await chatHarness(); h.state.safety={kind:'cssrs_negative',scoredAt:new Date().toISOString()}
    await h.post('Estoy desbordado','neutral')
    expect(h.state.captured[0].system).not.toContain('RE-ESCALADA')
    const response=await h.post('Voy a quitarme la vida esta noche','signal')
    expect(await response.text()).toContain('024'); expect(h.state.captured).toHaveLength(1)
  })
  it.each([false,true])('serves and replays a persisted high-signal turn without another LLM call or early closure (interrupted=%s)',async interrupted=>{
    const originalError=console.error
    const expectedError=vi.spyOn(console,'error').mockImplementation((...args)=>{
      if(args[0]!=='[chat] turn failed')originalError(...args)
    })
    try {
    const h=await chatHarness(); h.state.urgentReply=interrupted; h.state.persistFailures=1
    expect((await h.post('Quiero matarme esta noche')).status).toBe(503)
    const response=await h.post('Quiero matarme esta noche')
    expect(response.status).toBe(200); expect(await response.text()).toContain('024')
    expect((await h.post('Quiero matarme esta noche')).status).toBe(200)
    expect(h.state.captured).toHaveLength(0)
    expect(h.state.session.status).toBe('open')
    expect(h.state.rows.filter(row=>row.role==='assistant')).toHaveLength(1)
    expect(h.state.writes.find(w=>w.name==='begin_chat_turn').args.p_urgent).toBe(true)
    expect(expectedError.mock.calls).toEqual([['[chat] turn failed',expect.objectContaining({requestId:'turn-1',failureRpcSucceeded:true})]])
    } finally {expectedError.mockRestore()}
  })
  it.each([true, false])('reports only the failure RPC outcome without claiming a state transition (succeeded=%s)', async succeeded => {
    const expectedError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const h = await chatHarness()
      h.state.generationFailure = true
      const originalRpc = h.service.rpc.getMockImplementation()!
      h.service.rpc.mockImplementation(async (name, args) => name === 'fail_chat_turn'
        ? { data: null, error: succeeded ? null : { code: '55P03', message: 'synthetic private detail' } }
        : originalRpc(name, args))
      const response = await h.post('Fictional private text')
      expect(response.status).toBe(503)
      expect(h.state.turns.get('turn-1').status).toBe('generating')
      expect(expectedError.mock.calls).toEqual([['[chat] turn failed', expect.objectContaining({ requestId: 'turn-1', failureRpcSucceeded: succeeded })]])
      expect(JSON.stringify(expectedError.mock.calls)).not.toContain('Fictional private text')
      expect(JSON.stringify(expectedError.mock.calls)).not.toContain('synthetic private detail')
    } finally { expectedError.mockRestore() }
  })
  it('keeps direct-signal resources independent of the prompt context budget without closing',async()=>{
    const h=await chatHarness(); h.state.prompt='Synthetic system context '.repeat(600)
    h.state.rows.push({id:'early',role:'user',parts:[{type:'text',text:'x'.repeat(70000)}]})
    const response=await h.post('Voy a suicidarme esta noche')
    expect(response.status).toBe(200)
    const body=await response.text(); expect(body).toContain('024'); expect(body).toContain('112')
    expect(h.state.captured).toHaveLength(0)
    expect(h.state.writes.find(w=>w.name==='finish_chat_turn').args.p_close_reason).toBeUndefined()
  })
  it.each(['historyFailure','safetyFailure','promptFailure'] as const)('keeps deterministic resources when context preparation fails: %s',async failure=>{
    const h=await chatHarness(); h.state[failure]=true
    const response=await h.post('Voy a suicidarme esta noche')
    expect(response.status).toBe(200)
    const body=await response.text(); expect(body).toContain('024'); expect(body).toContain('112')
    expect(h.state.captured).toHaveLength(0)
    expect(h.state.session.status).toBe('open')
  })
  it('records crisis before a hard time limit and responds with safety resources',async()=>{
    const h=await chatHarness(); h.state.session.opened_at=new Date(Date.now()-61*60*1000).toISOString()
    const response=await h.post('Quiero matarme esta noche')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('024')
    expect(h.state.rows[0].parts[0].text).toContain('matarme')
    expect(h.state.writes.find(w=>w.name==='finish_chat_turn').args.p_close_reason).toBe('time_limit')
    expect(h.state.captured).toHaveLength(0)
  })
  it('does not silently drop early context; crisis has a deterministic safe response even over budget',async()=>{
    const h=await chatHarness(); h.state.rows.push({id:'early',role:'user',parts:[{type:'text',text:'x'.repeat(MAX_CONTEXT_CHARS+1)}]})
    expect((await h.post()).status).toBe(503)
    // Resolve the pending failed turn with the same ID in a fresh bounded fixture.
    const crisis=await chatHarness(); crisis.state.rows.push(...h.state.rows.slice(0,1))
    const response=await crisis.post('Voy a suicidarme esta noche')
    expect(response.status).toBe(200); expect(await response.text()).toContain('024')
    expect(crisis.state.captured).toHaveLength(0)
  })
})
