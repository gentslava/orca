import type { McpServerDetails } from '@/runtime/mcp-servers/mcp-servers-client'
import type { BotToolInput } from '../../../../../shared/bot-tools'
/** The server as another host adds it: the same address or command, without its saved values. */
export function withoutSecrets({ server }: McpServerDetails): BotToolInput {
  return 'url' in server
    ? { name: server.name, url: server.url, transport: 'http', headers: [] }
    : { name: server.name, command: server.command, args: server.args, env: [] }
}
