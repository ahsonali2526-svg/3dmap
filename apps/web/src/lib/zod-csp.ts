import { z } from 'zod';

/**
 * Must be the FIRST import of the app (see main.tsx).
 *
 * zod can compile object schemas into generated functions. To find out whether
 * it may, it tries `new Function('')` once, when the first object schema is
 * created. Our Content-Security-Policy forbids evaluating strings as code (no
 * 'unsafe-eval'), so that probe is blocked: harmless, but the browser reports
 * a policy violation on every page load, which would drown a real one.
 * `jitless` tells zod not to try. Found by the end-to-end tests, which fail on
 * any CSP violation.
 */
z.config({ jitless: true });
