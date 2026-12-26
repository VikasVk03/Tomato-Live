import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';

export async function registerSwagger(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'Tomato Live API',
        description: 'Order dispatch and live delivery tracking backend.',
        version: '0.1.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
          webhookSignature: {
            type: 'apiKey',
            in: 'header',
            name: 'X-Signature',
          },
        },
      },
      tags: [
        { name: 'Health', description: 'Liveness and readiness probes' },
        { name: 'Auth', description: 'Authentication endpoints' },
        { name: 'Restaurants & Menu', description: 'Browse restaurants, menus, and manage dishes' },
        { name: 'Orders', description: 'Order creation, retrieval, and lifecycle' },
        { name: 'Riders & Locations', description: 'Rider location pings and availability' },
        { name: 'Dispatch & Offers', description: 'Rider offers and assignment acceptance' },
        { name: 'Payments', description: 'Signed payment webhook ingestion' },
        { name: 'Tracking (SSE)', description: 'Real-time order tracking stream' },
        { name: 'AI Support', description: 'Tool-grounded customer support' },
        { name: 'Evaluation', description: 'Environment-gated evaluation hooks' },
      ],
    },
    transformObject: (doc) => {
      const spec = 'openapiObject' in doc ? doc.openapiObject : doc.swaggerObject;
      const paths = (spec as { paths?: Record<string, Record<string, unknown>> }).paths;
      if (!paths) return spec;

      const setBodyExamples = (
        route: string,
        method: string,
        examples: Record<string, { summary: string; value: Record<string, unknown> }>
      ) => {
        const op = paths[route]?.[method] as
          | { requestBody?: { content?: Record<string, Record<string, unknown>> } }
          | undefined;
        const jsonContent = op?.requestBody?.content?.['application/json'];
        if (jsonContent) {
          jsonContent.examples = examples;
        }
      };

      setBodyExamples('/api/auth/register', 'post', {
        customer: {
          summary: 'Customer account',
          value: {
            email: 'customer@tomato.test',
            password: 'Password#123',
            role: 'customer',
          },
        },
        rider: {
          summary: 'Rider account',
          value: {
            email: 'rider@tomato.test',
            password: 'Password#123',
            role: 'rider',
            capacity: 2,
          },
        },
        restaurant: {
          summary: 'Restaurant account',
          value: {
            email: 'restaurant@tomato.test',
            password: 'Password#123',
            role: 'restaurant',
            restaurant_name: 'Spice Hub',
            lat: 19.2183,
            lng: 72.9781,
          },
        },
      });

      setBodyExamples('/api/auth/login', 'post', {
        customer: {
          summary: 'Customer login',
          value: {
            email: 'customer@tomato.test',
            password: 'Password#123',
          },
        },
        rider: {
          summary: 'Rider login',
          value: {
            email: 'rider@tomato.test',
            password: 'Password#123',
          },
        },
        restaurant: {
          summary: 'Restaurant login',
          value: {
            email: 'restaurant@tomato.test',
            password: 'Password#123',
          },
        },
      });

      setBodyExamples('/api/restaurants/{id}/menu', 'post', {
        starter_veg: {
          summary: 'Veg starter (Paneer Tikka)',
          value: {
            name: 'Paneer Tikka',
            description: 'Char-grilled cottage cheese cubes in spiced yogurt marinade',
            category: 'Starters',
            price: 299,
            is_veg: true,
            is_available: true,
          },
        },
        main_non_veg: {
          summary: 'Non-veg main (Chicken Biryani)',
          value: {
            name: 'Chicken Dum Biryani',
            description: 'Fragrant basmati rice slow-cooked with saffron and spiced chicken',
            category: 'Mains',
            price: 349,
            is_veg: false,
            is_available: true,
          },
        },
        bread: {
          summary: 'Bread (Butter Naan)',
          value: {
            name: 'Butter Naan',
            description: 'Soft tandoori flatbread brushed with melted butter',
            category: 'Breads',
            price: 60,
            is_veg: true,
            is_available: true,
          },
        },
      });

      setBodyExamples('/api/restaurants/{id}/menu/{itemId}', 'patch', {
        mark_out_of_stock: {
          summary: 'Mark dish out of stock',
          value: {
            is_available: false,
          },
        },
        update_price: {
          summary: 'Update price and availability',
          value: {
            price: 329,
            is_available: true,
          },
        },
      });

      setBodyExamples('/api/orders', 'post', {
        catalog_order: {
          summary: 'From restaurant menu (recommended — server-verified price)',
          value: {
            restaurant_id: '00000000-0000-0000-0000-000000000001',
            items: [
              {
                menu_item_id: '00000000-0000-0000-0000-000000000002',
                quantity: 2,
              },
            ],
            delivery_location: { lat: 19.245, lng: 72.978 },
          },
        },
        inline_order: {
          summary: 'Inline items (eval contract compatible)',
          value: {
            restaurant_id: '00000000-0000-0000-0000-000000000001',
            items: [{ name: 'Chicken Biryani', quantity: 1, unit_price: 250 }],
            delivery_location: { lat: 19.245, lng: 72.978 },
          },
        },
      });

      return spec;
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });
}
