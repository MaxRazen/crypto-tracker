import { createInterface } from 'readline';
import { createWebAuth, parseWebAuth } from './web-auth';

async function main() {
  const username = process.argv[2];

  process.stderr.write('Password: ');
  // No output stream, so a typed password is not echoed.
  const rl = createInterface({
    input: process.stdin,
    terminal: process.stdin.isTTY,
  });
  let password = '';
  for await (const line of rl) {
    password = line;
    break;
  }
  process.stderr.write('\n');

  const value = password && (await createWebAuth(username ?? '', password));
  if (!parseWebAuth(value)) {
    throw new Error(
      'Usage: yarn auth:hash <username> (no ":" in it, password required)',
    );
  }
  console.log(`WEB_AUTH=${value}`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
