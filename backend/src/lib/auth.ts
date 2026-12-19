import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { HttpError, forbidden } from './errors';
import type { User } from './types';

/**
 * API Gateway's JWT authorizer has already verified the Cognito token's signature,
 * issuer, audience and expiry before Lambda runs. Here we only read its claims.
 * HTTP APIs pass array claims as a string like "[coordinators]", so we parse both forms.
 */
export function userFrom(event: APIGatewayProxyEventV2WithJWTAuthorizer): User {
  const claims = (event.requestContext.authorizer?.jwt?.claims ?? {}) as Record<string, unknown>;
  const sub = claims.sub ? String(claims.sub) : '';
  if (!sub) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in required');
  const raw = claims['cognito:groups'];
  const groups = Array.isArray(raw)
    ? raw.map(String)
    : String(raw ?? '').replace(/^\[|\]$/g, '').split(/[\s,]+/).filter(Boolean);
  const email = claims.email ? String(claims.email) : undefined;
  const name = String(claims.name ?? email?.split('@')[0] ?? 'Volunteer').slice(0, 60);
  return { sub, name, email, isCoordinator: groups.includes('coordinators') };
}

export function requireCoordinator(user: User) {
  if (!user.isCoordinator) throw forbidden();
}
