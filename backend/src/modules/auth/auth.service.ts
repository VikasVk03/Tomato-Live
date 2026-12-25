import { ForbiddenError, UnauthorizedError } from '../../shared/errors.js';
import type { AuthRepository } from './auth.repository.js';
import type { AuthTokenPayload } from './auth.types.js';
import { verifyPassword } from './password.js';

export interface LoginResult {
  token: string;
  user: {
    id: string;
    role: AuthTokenPayload['role'];
    customer_id?: string;
    restaurant_id?: string;
    rider_id?: string;
  };
}

export interface AuthServiceDeps {
  repo: AuthRepository;
  signToken: (payload: AuthTokenPayload) => string;
}

export function createAuthService(deps: AuthServiceDeps) {
  return {
    async login(email: string, password: string): Promise<LoginResult> {
      const user = await deps.repo.findByEmail(email);
      if (!user) {
        throw new UnauthorizedError('UNAUTHORIZED', 'Invalid email or password.');
      }

      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) {
        throw new UnauthorizedError('UNAUTHORIZED', 'Invalid email or password.');
      }

      if (user.status !== 'ACTIVE') {
        throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Account is suspended or disabled.');
      }

      const payload: AuthTokenPayload = {
        sub: user.id,
        role: user.role,
        ...(user.customerId ? { customer_id: user.customerId } : {}),
        ...(user.restaurantId ? { restaurant_id: user.restaurantId } : {}),
        ...(user.riderId ? { rider_id: user.riderId } : {}),
      };

      const token = deps.signToken(payload);

      return {
        token,
        user: {
          id: user.id,
          role: user.role,
          ...(user.customerId ? { customer_id: user.customerId } : {}),
          ...(user.restaurantId ? { restaurant_id: user.restaurantId } : {}),
          ...(user.riderId ? { rider_id: user.riderId } : {}),
        },
      };
    },
  };
}
