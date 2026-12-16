import { runChecks } from './scheduled.js';
try {
  const result = await runChecks(process.env);
  console.log(JSON.stringify(result));
  if (result.failed) process.exitCode = 1;
} catch {
  console.error(
    'Built-in checks unavailable. Check the private scheduler environment and database.',
  );
  process.exitCode = 1;
}
