import { settings } from './access.js';
import { enroll } from './enrollment.js';
try {
  await enroll(settings(process.env), process.env, process.argv[2] ?? '');
  console.log('Operator assignment saved.');
} catch {
  console.error(
    'Could not confirm the assignment. Check owner access and the private settings. Retry the same operation after a connection failure.',
  );
  process.exitCode = 1;
}
