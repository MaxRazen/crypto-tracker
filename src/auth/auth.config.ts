import { registerAs } from '@nestjs/config';

export type AuthConfig = {
  jwtSecret: string;
  jwtPublicKey?: string; // For RS256, if using public key verification
  jwtAlgorithm?: string; // 'HS256' (default) or 'RS256'
  jwtExpiresIn?: string; // 1h, 1d
  webAuth?: string; // username:salt:hash, see `yarn auth:hash`
};

export default registerAs('auth', (): AuthConfig => {
  const config: AuthConfig = {
    jwtSecret: process.env.JWT_SECRET || '',
    jwtPublicKey: process.env.JWT_PUBLIC_KEY,
    jwtAlgorithm: process.env.JWT_ALGORITHM || 'HS256',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
    webAuth: process.env.WEB_AUTH,
  };

  // Anyone can forge a token with the defaults, and live mode trades real money
  if (
    (process.env.MODE || '').toLowerCase() === 'live' &&
    ['', 'secret'].includes(config.jwtSecret)
  ) {
    throw new Error(
      'Refusing to start in MODE=live with an empty or default JWT_SECRET',
    );
  }
  return config;
});
