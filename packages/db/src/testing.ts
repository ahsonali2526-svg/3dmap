import { appRoleUrl, provisionAppRole } from './app-role';

/**
 * Password of the application role on TEST database servers. One constant for
 * every package's tests on purpose: roles are cluster-wide, and in CI the
 * suites of several packages share one PostgreSQL server at the same time.
 * Not a secret; it only ever exists on throwaway servers.
 */
export const TEST_APP_ROLE_PASSWORD = 'pk3d-test-app-role';

/** Let the application role log in on a test server. Call once, from a global setup. */
export async function provisionTestAppRole(ownerUrl: string): Promise<void> {
  await provisionAppRole({ ownerUrl, password: TEST_APP_ROLE_PASSWORD });
}

/** The URL the application would use for the database behind `ownerUrl` (any database name). */
export function testAppRoleUrl(ownerUrl: string): string {
  return appRoleUrl(ownerUrl, TEST_APP_ROLE_PASSWORD);
}
