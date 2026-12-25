import { globSync } from 'fs';
import { join } from 'path';
import { GUARDS_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from './jwt-auth.guard';

const PUBLIC_ROUTES = ['AppController.health', 'AuthController.login'];

const isGuarded = (target: object) =>
  (Reflect.getMetadata(GUARDS_METADATA, target) ?? []).includes(JwtAuthGuard);

it('requires a JWT on every route except the public ones', async () => {
  const src = join(__dirname, '..');
  const modules = await Promise.all(
    globSync('**/*.controller.ts', { cwd: src }).map(
      (file) => import(join(src, file)),
    ),
  );
  const unguarded = modules
    .flatMap((module) => Object.values<any>(module))
    .flatMap((controller) =>
      Object.getOwnPropertyNames(controller.prototype)
        .filter((name) => {
          const handler = controller.prototype[name];
          return (
            Reflect.hasMetadata(METHOD_METADATA, handler) &&
            !isGuarded(controller) &&
            !isGuarded(handler)
          );
        })
        .map((name) => `${controller.name}.${name}`),
    );

  expect(unguarded.sort()).toEqual(PUBLIC_ROUTES);
});
