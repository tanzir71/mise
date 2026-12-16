import { monitorOperators } from './monitor.js';
try {
  const result = await monitorOperators(process.env);
  console.log(JSON.stringify(result));
  if (result.failed) process.exitCode = 1;
} catch {
  // Do not log environment values, signed URLs, response bodies or parser errors.
  console.error(
    'Operator monitor unavailable. Check the private configuration and database.',
  );
  process.exitCode = 1;
}
