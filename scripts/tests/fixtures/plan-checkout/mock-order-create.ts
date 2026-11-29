// Test double for @/lib/order-create: records the products-path call.
import { record } from "./state";
export async function createProductsOrder(userId: string, body: unknown) {
  record("createProductsOrder", userId, body);
  return { status: 200, body: { url: "https://hyp.mock.example.test/pay?order=products" } };
}
