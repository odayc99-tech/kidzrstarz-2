import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle as offlineDrizzle } from "drizzle-orm/mysql-proxy";

const mocks = vi.hoisted(() => ({ factory: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.factory }));
import { updateOrderPayment } from "./db";

let row: { id: number; paymentStatus: string; stripePaymentIntentId: string | null; paidAt: unknown; updatedAt: number };
let statements: string[];
const fakeDb = offlineDrizzle(async (sql, params) => {
  statements.push(sql);
  if (!sql.startsWith("update `orders` set ")) throw new Error("Unexpected SQL in offline fixture");
  expect(sql).toContain('where (`orders`.`id` = ? and `orders`.`paymentStatus` = ?)');
  expect(params.slice(-2)).toEqual([22, "unpaid"]);
  const affectedRows = Number(row.id === params.at(-2) && row.paymentStatus === params.at(-1));
  if (affectedRows) {
    row.paymentStatus = String(params[0]);
    row.stripePaymentIntentId = String(params[1]);
    row.paidAt = params[2];
    row.updatedAt++;
  }
  return { rows: [{ affectedRows }] };
});
beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://offline.invalid/not-a-real-connection");
  mocks.factory.mockReturnValue(fakeDb);
  row = { id: 22, paymentStatus: "unpaid", stripePaymentIntentId: null, paidAt: null, updatedAt: 10 };
  statements = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("atomic paid transition uses real generated MySQL predicates", () => {
  it("allows only one of two callbacks to set paid fields and advance the worker timestamp", async () => {
    const first = new Date("2026-12-01T01:00:00Z");
    await Promise.all([
      updateOrderPayment(22, { paymentStatus: "paid", stripePaymentIntentId: "pi_original", paidAt: first }),
      updateOrderPayment(22, { paymentStatus: "paid", stripePaymentIntentId: "pi_duplicate", paidAt: new Date("2026-12-01T02:00:00Z") }),
    ]);
    expect(statements).toHaveLength(2);
    expect(row.paymentStatus).toBe("paid");
    expect(row.stripePaymentIntentId).toBe("pi_original");
    expect(row.updatedAt).toBe(11);
  });
  it.each(["paid", "refunded"])("does not rewrite an already %s order", async paymentStatus => {
    row.paymentStatus = paymentStatus;
    row.stripePaymentIntentId = "pi_existing";
    row.paidAt = "existing-timestamp";
    const before = { ...row };
    await updateOrderPayment(22, { paymentStatus: "paid", stripePaymentIntentId: "pi_new", paidAt: new Date() });
    expect(row).toEqual(before);
  });
});
