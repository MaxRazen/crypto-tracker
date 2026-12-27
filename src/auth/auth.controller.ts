import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ArrayNotEmpty,
  IsIn,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { randomUUID } from 'crypto';
import { AuthConfig } from './auth.config';
import { parseWebAuth, verifyWebAuth } from './web-auth';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  AGENT_SCOPES,
  AgentScope,
  AgentTokenEntity,
} from './agent-token.entity';

class LoginDto {
  @IsString()
  username: string;

  @IsString()
  password: string;
}

class CreateAgentTokenDto {
  @ApiProperty({ example: 'nightly-review' })
  @Matches(/^[\w-]{1,40}$/, {
    message: 'name must be 1-40 letters, digits, - or _',
  })
  name: string;

  @ApiProperty({ enum: AGENT_SCOPES, isArray: true, example: ['read'] })
  @ArrayNotEmpty()
  @IsIn(AGENT_SCOPES, { each: true })
  scopes: AgentScope[];

  @ApiPropertyOptional({ example: '90d', default: '90d' })
  @IsOptional()
  @Matches(/^\d+[hd]$/, { message: 'expiresIn must look like 12h or 90d' })
  expiresIn?: string;
}

@ApiTags('auth')
@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectRepository(AgentTokenEntity)
    private readonly agentTokens: Repository<AgentTokenEntity>,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with username and password' })
  @ApiResponse({ status: 200, description: 'Returns JWT access token' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(@Body() dto: LoginDto) {
    const authConfig = this.configService.get<AuthConfig>('auth');
    const webAuth = parseWebAuth(authConfig?.webAuth);

    if (!webAuth) {
      throw new UnauthorizedException('Auth not configured');
    }

    if (!(await verifyWebAuth(webAuth, dto.username, dto.password))) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const payload = { sub: webAuth.username, username: webAuth.username };
    const accessToken = this.jwtService.sign(payload, {
      expiresIn: authConfig.jwtExpiresIn,
    });

    return {
      access_token: accessToken,
    };
  }

  @Post('agent-tokens')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary:
      'Mint a long-lived token for an AI agent (valid for /mcp and /api/agent/runs only)',
    description: 'The token is returned once and never stored.',
  })
  async createAgentToken(@Body() dto: CreateAgentTokenDto) {
    const jti = randomUUID();
    const token = this.jwtService.sign(
      { sub: `agent:${dto.name}`, role: 'agent', scopes: dto.scopes },
      { expiresIn: dto.expiresIn || '90d', jwtid: jti },
    );
    const row: AgentTokenEntity = {
      jti,
      name: dto.name,
      scopes: dto.scopes,
      createdAt: Date.now(),
      expiresAt: this.jwtService.decode(token).exp * 1000,
    };
    await this.agentTokens.insert(row);
    return { ...row, token };
  }

  @Get('agent-tokens')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'List agent tokens (without the token itself)' })
  listAgentTokens() {
    return this.agentTokens.find({ order: { createdAt: 'DESC' } });
  }

  @Delete('agent-tokens/:jti')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke an agent token, effective immediately' })
  async revokeAgentToken(@Param('jti') jti: string) {
    await this.agentTokens.update({ jti }, { revokedAt: Date.now() });
  }
}
