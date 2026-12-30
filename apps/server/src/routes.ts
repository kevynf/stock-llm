import type { FastifyInstance } from 'fastify'
import { automationRoutes } from './automation/routes.js'
import { boardRoutes } from './board/routes.js'
import { chatRoutes } from './chat/routes.js'
import { knowledgeRoutes } from './knowledge/routes.js'
import { researchRoutes } from './research/routes.js'
import { settingsRoutes } from './settings/routes.js'
import { watchlistRoutes } from './watchlist/routes.js'
import { workspaceRoutes } from './workspace/routes.js'

export function routes(app: FastifyInstance) {
  chatRoutes(app)
  workspaceRoutes(app)
  researchRoutes(app)
  automationRoutes(app)
  boardRoutes(app)
  knowledgeRoutes(app)
  watchlistRoutes(app)
  settingsRoutes(app)
}
