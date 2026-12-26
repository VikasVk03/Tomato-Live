import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import type { RestaurantsRepository } from './restaurants.repository.js';
import type {
  CreateMenuItemInput,
  MenuItemDTO,
  RestaurantDTO,
  UpdateMenuItemInput,
} from './restaurants.types.js';

export function createRestaurantsService(repo: RestaurantsRepository) {
  function assertCanManageRestaurant(actor: AuthTokenPayload, restaurantId: string): void {
    if (actor.role === 'admin') return;
    if (actor.role === 'restaurant' && actor.restaurant_id === restaurantId) return;
    throw new ForbiddenError('FORBIDDEN', 'You can only manage your own restaurant menu.');
  }

  return {
    async listRestaurants(params: {
      q?: string;
      limit?: number;
      offset?: number;
    }): Promise<{ restaurants: RestaurantDTO[] }> {
      const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
      const offset = Math.max(params.offset ?? 0, 0);
      const restaurants = await repo.listRestaurants({
        ...(params.q ? { q: params.q } : {}),
        limit,
        offset,
      });
      return { restaurants };
    },

    async getRestaurantMenu(
      restaurantId: string,
      params: { category?: string; vegOnly?: boolean; includeUnavailable?: boolean }
    ): Promise<{ restaurant: RestaurantDTO; items: MenuItemDTO[] }> {
      const restaurant = await repo.findRestaurantById(restaurantId);
      if (!restaurant) {
        throw new NotFoundError('RESTAURANT_NOT_FOUND', 'Restaurant not found or inactive.');
      }
      const items = await repo.listMenuItems(restaurantId, {
        ...(params.category ? { category: params.category } : {}),
        ...(params.vegOnly !== undefined ? { vegOnly: params.vegOnly } : {}),
        availableOnly: !params.includeUnavailable,
      });
      return { restaurant, items };
    },

    async addMenuItem(
      actor: AuthTokenPayload,
      restaurantId: string,
      input: CreateMenuItemInput
    ): Promise<MenuItemDTO> {
      assertCanManageRestaurant(actor, restaurantId);
      const restaurant = await repo.findRestaurantById(restaurantId);
      if (!restaurant) {
        throw new NotFoundError('RESTAURANT_NOT_FOUND', 'Restaurant not found or inactive.');
      }
      return repo.createMenuItem(restaurantId, input);
    },

    async updateMenuItem(
      actor: AuthTokenPayload,
      restaurantId: string,
      itemId: string,
      input: UpdateMenuItemInput
    ): Promise<MenuItemDTO> {
      assertCanManageRestaurant(actor, restaurantId);
      const updated = await repo.updateMenuItem(restaurantId, itemId, input);
      if (!updated) {
        throw new NotFoundError('MENU_ITEM_NOT_FOUND', 'Menu item not found for this restaurant.');
      }
      return updated;
    },
  };
}

export type RestaurantsService = ReturnType<typeof createRestaurantsService>;
