import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { createWebAuth } from './web-auth';

describe('AuthController', () => {
  let webAuth: string;

  const login = (value: string | undefined, username: any, password: any) =>
    new AuthController(
      new JwtService({ secret: 'test' }),
      new ConfigService({ auth: { webAuth: value, jwtExpiresIn: '1h' } }),
      null, // agent tokens, not used by login
    ).login({ username, password });

  beforeAll(async () => {
    webAuth = await createWebAuth('max', 's3cret:пароль');
  });

  it('issues a token for the right credentials', async () => {
    const { access_token } = await login(webAuth, 'max', 's3cret:пароль');
    expect(new JwtService({ secret: 'test' }).verify(access_token).sub).toBe(
      'max',
    );
  });

  it.each([
    ['wrong password', 'max', 'nope'],
    ['wrong username', 'admin', 's3cret:пароль'],
    ['missing password', 'max', undefined],
    ['non-string password', 'max', { a: 1 }],
  ])('rejects %s', async (_name, username, password) => {
    await expect(login(webAuth, username, password)).rejects.toThrow(
      new UnauthorizedException('Invalid credentials'),
    );
  });

  it.each([undefined, '', 'admin:admin', 'admin::', 'admin:zz:zz'])(
    'refuses login when WEB_AUTH is %p',
    async (value) => {
      await expect(login(value, 'admin', 'admin')).rejects.toThrow(
        new UnauthorizedException('Auth not configured'),
      );
    },
  );
});
