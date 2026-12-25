import {
  Controller,
  Post,
  Body,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthConfig } from './auth.config';
import { parseWebAuth, verifyWebAuth } from './web-auth';

class LoginDto {
  username: string;
  password: string;
}

@ApiTags('auth')
@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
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
}
