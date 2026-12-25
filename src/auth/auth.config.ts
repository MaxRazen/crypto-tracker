import { registerAs } from '@nestjs/config';

export type AuthConfig = {
  jwtSecret: string;
  jwtPublicKey?: string; // For RS256, if using public key verification
  jwtAlgorithm?: string; // 'HS256' (default) or 'RS256'
  jwtExpiresIn?: string; // 1h, 1d
  webAuth?: string; // username:salt:hash, see `yarn auth:hash`
};

export default registerAs(
  'auth',
  (): AuthConfig => ({
    jwtSecret: process.env.JWT_SECRET || '',
    jwtPublicKey: process.env.JWT_PUBLIC_KEY,
    jwtAlgorithm: process.env.JWT_ALGORITHM || 'HS256',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
    webAuth: process.env.WEB_AUTH,
  }),
);
