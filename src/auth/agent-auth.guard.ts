import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentScope, AgentTokenEntity } from './agent-token.entity';

export type AgentPrincipal = { name: string; scopes: AgentScope[] };

/** Accepts only agent tokens that are registered and not revoked. Sets `req.agent`. */
@Injectable()
export class AgentAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @InjectRepository(AgentTokenEntity)
    private readonly tokens: Repository<AgentTokenEntity>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];

    let payload: { role?: string; jti?: string };
    try {
      payload = this.jwtService.verify(token, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Invalid token');
    }

    const row =
      payload.role === 'agent' && payload.jti
        ? await this.tokens.findOneBy({ jti: payload.jti })
        : null;
    if (!row || row.revokedAt) {
      throw new UnauthorizedException('A valid agent token is required');
    }

    await this.tokens.update({ jti: row.jti }, { lastUsedAt: Date.now() });
    req.agent = { name: row.name, scopes: row.scopes } as AgentPrincipal;
    return true;
  }
}
