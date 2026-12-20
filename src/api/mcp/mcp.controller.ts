import {
  All,
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AgentAuthGuard, AgentPrincipal } from '../../auth/agent-auth.guard';
import {
  errorText,
  MCP_INSTRUCTIONS,
  McpService,
  RpcError,
} from './mcp.service';

// Newest first. Only tools are offered, and their wire format is the same in all of these.
const PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

/**
 * MCP server over stateless Streamable HTTP: one JSON-RPC message per POST,
 * one JSON response, no sessions and no server-initiated stream.
 */
// shortcut: hand-rolled JSON-RPC for initialize / ping / tools only, switch to the official MCP SDK when resources, prompts or streaming are needed
@ApiExcludeController()
@Controller('mcp')
export class McpController {
  constructor(private readonly mcp: McpService) {}

  @Post()
  @UseGuards(AgentAuthGuard)
  @HttpCode(200)
  async handle(
    @Body() msg: any,
    @Req() req: { agent: AgentPrincipal },
    @Res({ passthrough: true }) res: any,
  ) {
    if (!msg || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
      res.status(400);
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Expected one JSON-RPC 2.0 message' },
      };
    }

    // Notifications and responses get no reply
    if (typeof msg.method !== 'string' || msg.id === undefined) {
      res.status(202);
      return;
    }

    try {
      const result = await this.dispatch(
        msg.method,
        msg.params ?? {},
        req.agent,
      );
      return { jsonrpc: '2.0', id: msg.id, result };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: err instanceof RpcError ? err.code : -32603,
          message: errorText(err),
        },
      };
    }
  }

  // GET would open a server stream and DELETE end a session; this server has neither
  @All()
  notAllowed(@Res() res: any) {
    res.status(405).set('Allow', 'POST').end();
  }

  private async dispatch(method: string, params: any, agent: AgentPrincipal) {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: PROTOCOL_VERSIONS.includes(params.protocolVersion)
            ? params.protocolVersion
            : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'crypto-tracker', version: '0.0.1' },
          instructions: MCP_INSTRUCTIONS,
        };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: this.mcp.list(agent) };
      case 'tools/call':
        try {
          const result = await this.mcp.call(
            params.name,
            params.arguments ?? {},
            agent,
          );
          return {
            content: [{ type: 'text', text: JSON.stringify(result ?? null) }],
          };
        } catch (err) {
          if (err instanceof RpcError) throw err;
          // The tool ran and failed: the agent should read this and adapt
          return {
            content: [{ type: 'text', text: errorText(err) }],
            isError: true,
          };
        }
      default:
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
  }
}
