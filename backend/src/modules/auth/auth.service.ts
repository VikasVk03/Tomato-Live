import { ForbiddenError, UnauthorizedError } from '../../shared/errors.js';
import type { AuthRepository, SelfRegisterRole } from './auth.repository.js';
import type { AuthTokenPayload, UserWithProfiles } from './auth.types.js';
import { hashPassword, verifyPassword } from './password.js';

export interface RegisterInput {
  email: string;
  password: string;
  role?: SelfRegisterRole;
  capacity?: number;
  restaurant_name?: string;
  lat?: number;
  lng?: number;
}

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

function issueAuthResult(
  user: UserWithProfiles,
  signToken: (payload: AuthTokenPayload) => string
): LoginResult {
  const payload: AuthTokenPayload = {
    sub: user.id,
    role: user.role,
    ...(user.customerId ? { customer_id: user.customerId } : {}),
    ...(user.restaurantId ? { restaurant_id: user.restaurantId } : {}),
    ...(user.riderId ? { rider_id: user.riderId } : {}),
  };

  return {
    token: signToken(payload),
    user: {
      id: user.id,
      role: user.role,
      ...(user.customerId ? { customer_id: user.customerId } : {}),
      ...(user.restaurantId ? { restaurant_id: user.restaurantId } : {}),
      ...(user.riderId ? { rider_id: user.riderId } : {}),
    },
  };
}

export function createAuthService(deps: AuthServiceDeps) {
  return {
    async register(input: RegisterInput): Promise<LoginResult> {
      const passwordHash = await hashPassword(input.password);
      const user = await deps.repo.createAccount({
        email: input.email,
        passwordHash,
        role: input.role ?? 'customer',
        ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
        ...(input.restaurant_name !== undefined ? { restaurantName: input.restaurant_name } : {}),
        ...(input.lat !== undefined ? { lat: input.lat } : {}),
        ...(input.lng !== undefined ? { lng: input.lng } : {}),
      });
      return issueAuthResult(user, deps.signToken);
    },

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

      return issueAuthResult(user, deps.signToken);
    },
  };
}
