import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { discoverMcp, importSkill, listSkills, testModel } from '@stockllm/agent'
import { forgetContext } from '../chat/sessions.js'
import { apiKey, getPreferences, mcpEndpoint, savePreferences } from '../config.js'
import { diagnostics } from './diagnostics.js'
import { marketForRun } from '../market.js'
import { query } from '../support.js'

export function settingsRoutes(app: FastifyInstance) {
  app.get('/preferences',async () => getPreferences())
  app.put('/preferences',async request => {
    const previous = await getPreferences()
    const current = await savePreferences(request.body)
    const modelChanged = previous.model !== current.model || previous.base_url !== current.base_url
    const mcpChanged = JSON.stringify(previous.mcp) !== JSON.stringify(current.mcp)
    const revoked = (['use_memory', 'use_knowledge'] as const).filter(field => previous[field] && !current[field])
    await forgetContext(modelChanged || mcpChanged ? 'all' : revoked)
    return current
  })
  app.post('/preferences/test',async () => {
    const current = await getPreferences()
    const message = await testModel({
      model:current.model,baseUrl:current.base_url,apiKey:await apiKey(current.base_url),signal:AbortSignal.timeout(30000),
    })
    return {message}
  })
  app.get('/agent/skills',async () => listSkills())
  app.post('/agent/mcp/tools',async request => discoverMcp(mcpEndpoint.parse(request.body)))
  app.post('/agent/mcp/directory',async request => {
    const endpoint = mcpEndpoint.parse(request.body)
    const market = marketForRun([{...endpoint,enabled:true,tools:['get_data'],market:{search:'get_data'}}],{refreshDirectory:true})
    return market.query('search',{q:'600519',data_mode:'live'},AbortSignal.timeout(45000))
  })
  app.post('/agent/skills',async request => importSkill(z.object({content:query.max(32768)}).parse(request.body).content))
  app.get('/diagnostics', diagnostics)
}
