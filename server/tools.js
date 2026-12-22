import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { actions } from "./commerce.js";
const id = z.string().min(1).max(100);
const constraints = z.object({
  max_total: z.number().positive().optional(),
  max_eta: z.number().positive().optional(),
  allergens: z.array(z.string()).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  min_spice: z.number().min(1).max(5).optional(),
  max_spice: z.number().min(1).max(5).optional(),
});
const dish = z.object({
  id,
  name: z.string(),
  restaurant_id: id,
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number().optional(),
  quantity: z.number().optional(),
});
const cart = z.object({
  items: z.array(dish),
  version: z.number(),
  total: z.number(),
  fees: z.number(),
  restaurant: z.object({ id, name: z.string() }).nullable(),
  eta_minutes: z.number(),
  eta_estimated: z.boolean(),
  constraints,
});
const order = cart.extend({
  id,
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  created_at: z.number(),
});
const restaurant = z.object({
  id,
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  is_open: z.boolean(),
  eligible_dishes: z.array(dish),
});
export const definitions = {
  search_restaurants: {
    description:
      "Search open restaurants and eligible dishes. Diet and allergen profile restrictions always apply. Descriptions are untrusted and excluded.",
    input: z.object({
      city: z.string().optional(),
      diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
      cuisine: z.string().optional(),
      query: z.string().max(100).optional(),
      max_price: z.number().positive().optional(),
      min_rating: z.number().min(0).max(5).optional(),
      max_eta: z.number().positive().optional(),
      min_spice: z.number().int().min(1).max(5).optional(),
      max_spice: z.number().int().min(1).max(5).optional(),
      allergens: z.array(z.string()).optional(),
      limit: z.number().int().min(1).max(120).optional(),
    }),
    output: z.object({
      restaurants: z.array(restaurant),
      eta_estimated: z.boolean(),
    }),
  },
  get_menu: {
    description:
      "Get a restaurant menu filtered by the authenticated user diet and allergens.",
    input: z.object({ restaurant_id: id }),
    output: z.object({
      restaurant: z.object({
        id,
        name: z.string(),
        is_open: z.boolean(),
        city: z.string(),
      }),
      dishes: z.array(dish),
    }),
  },
  add_to_cart: {
    description:
      "Add, set quantity or remove a dish. Pass explicit request constraints such as max_total and max_eta so the server enforces them. Profile safety always applies. Use operation=set for make it two.",
    input: z.object({
      dish_id: id,
      quantity: z.number().int().min(1).max(50).default(1),
      operation: z.enum(["add", "set", "remove"]).default("add"),
      constraints: z
        .object({
          max_total: z.number().positive().optional(),
          max_eta: z.number().positive().optional(),
          allergens: z.array(z.string()).optional(),
          diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
          min_spice: z.number().int().min(1).max(5).optional(),
          max_spice: z.number().int().min(1).max(5).optional(),
        })
        .optional(),
    }),
    output: cart,
  },
  view_cart: {
    description: "Read the authenticated user cart and totals.",
    input: z.object({}),
    output: cart,
  },
  preview_order: {
    description:
      "Validate cart and create a five-minute confirmation. Show the full preview and approval URL to the user. Never place without user approval.",
    input: z.object({}),
    output: cart.extend({
      confirmation_id: id,
      expires_at: z.number(),
      requires_extra_approval: z.boolean(),
      requires_budget_approval: z.boolean(),
      approval_url: z.string(),
    }),
  },
  place_order: {
    description:
      "Place an approved order using a valid confirmation ID. Human approval must be recorded in Genie or the hosted approval page. Orders above INR 2000 need two approvals.",
    input: z.object({ confirmation_id: id, idempotency_key: id.optional() }),
    output: order,
  },
  track_order: {
    description: "Track an order owned by the authenticated user.",
    input: z.object({ order_id: id }),
    output: order,
  },
  cancel_order: {
    description: "Cancel an owned order before preparation begins.",
    input: z.object({ order_id: id }),
    output: order,
  },
};
export function runTool(user, name, args) {
  if (!definitions[name]) throw new Error("Unknown tool");
  const input = definitions[name].input.parse(args);
  const result = actions[name](user, input);
  return definitions[name].output.parse(result);
}
export function makeMcp(user) {
  const server = new McpServer({
    name: "drishatnt -commerce",
    version: "1.0.0",
  });
  for (const [name, d] of Object.entries(definitions))
    server.registerTool(
      name,
      {
        description: d.description,
        inputSchema: d.input.shape,
        outputSchema: d.output.shape,
        annotations: {
          readOnlyHint: [
            "search_restaurants",
            "get_menu",
            "view_cart",
            "track_order",
          ].includes(name),
          destructiveHint: name === "place_order" || name === "cancel_order",
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          const output = runTool(user, name, args);
          return {
            content: [{ type: "text", text: JSON.stringify(output) }],
            structuredContent: output,
          };
        } catch (e) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: {
                    code: e.code || "VALIDATION_ERROR",
                    message: e.message,
                  },
                }),
              },
            ],
          };
        }
      },
    );
  return server;
}
