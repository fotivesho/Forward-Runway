import { describe, expect, it } from "vitest";
import { parseCsv, readStatement, toCents, toIsoDate } from "./statement";

// Fictional rows in each bank's export layout.
const AMEX = `Date,Description,Amount,Extended Details,Appears On Your Statement As,Address,City/State,Zip Code,Country,Reference,Category
11/28/2026,"BLUE DOOR CAFE",45.50,"",BLUE DOOR CAFE,"1 Main St","SPRINGFIELD
IL",62701,UNITED STATES,'320263300123',Restaurant-Restaurant
11/27/2026,FRESH MARKET,63.25,,FRESH MARKET,,,,,'320263300124',Merchandise & Supplies-Groceries
11/26/2026,ONLINE PAYMENT - THANK YOU,-500.00,,,,,,,'320263300125',
11/25/2026,ACME OUTFITTERS,-20.00,,,,,,,'320263300126',Merchandise & Supplies-Clothing Stores`;

const APPLE = `Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD),Purchased By
11/28/2026,11/29/2026,"CORNER COFFEE 123 MAIN",Corner Coffee,Restaurants,Purchase,6.75,Alex
11/27/2026,11/28/2026,"CITY FUEL",City Fuel,Gas,Purchase,41.10,Alex
11/20/2026,11/20/2026,"ACH DEPOSIT INTERNET TRANSFER",Payment,Payment,Payment,-300.00,Alex`;

const BANK = `Account history
Posting Date,Description,Amount,Type,Balance
11/28/2026,PAYROLL ACME CORP,2500.00,ACH_CREDIT,3100.00
11/27/2026,GROCERY OUTLET,-54.20,DEBIT_CARD,600.00
11/27/2026,GROCERY OUTLET,-54.20,DEBIT_CARD,545.80`;

describe("reading a statement file", () => {
  it("handles quotes, commas and line breaks inside fields", () => {
    const rows = parseCsv('a,"b, c","d ""e""\nf"\n1,2,3');
    expect(rows).toEqual([["a", "b, c", 'd "e"\nf'], ["1", "2", "3"]]);
  });

  it("reads dates and amounts in the usual forms", () => {
    expect(toIsoDate("11/28/2026")).toBe("2026-11-28");
    expect(toIsoDate("2026-11-28")).toBe("2026-11-28");
    expect(toIsoDate("1/5/26")).toBe("2026-01-05");
    expect(toCents("$1,234.56")).toBe(123_456);
    expect(toCents("(12.50)")).toBe(-1_250);
    expect(toCents("-500.00")).toBe(-50_000);
  });

  it("reads an Amex export: charges out, payments and refunds in, categories mapped", () => {
    const r = readStatement(AMEX, true, "amex1");
    expect(r.format).toBe("amex");
    expect(r.rows).toHaveLength(4);
    expect(r.rows[0]).toMatchObject({ date: "2026-11-28", amountCents: 4_550, direction: "out", category: "Dining", description: "BLUE DOOR CAFE" });
    expect(r.rows[1]).toMatchObject({ category: "Groceries", direction: "out" });
    expect(r.rows[2]).toMatchObject({ kind: "card_payment", category: "Card payment", direction: "in", amountCents: 50_000 });
    expect(r.rows[3]).toMatchObject({ kind: "refund", direction: "in", category: "Shopping" });
    expect(r.rows[0]!.externalId).toBe("import:amex1:320263300123");
  });

  it("reads an Apple Card export", () => {
    const r = readStatement(APPLE, true, "apple1");
    expect(r.format).toBe("apple");
    expect(r.rows.map((x) => [x.description, x.category, x.direction])).toEqual([
      ["Corner Coffee", "Coffee", "out"],
      ["City Fuel", "Car", "out"],
      ["Payment", "Card payment", "in"],
    ]);
  });

  it("reads a bank file with a title line above the header; two identical purchases stay two", () => {
    const r = readStatement(BANK, false, "chk");
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ direction: "in", kind: "income", amountCents: 250_000 });
    expect(r.rows[1]).toMatchObject({ direction: "out", amountCents: 5_420, category: "Groceries" });
    expect(r.rows[1]!.externalId).not.toBe(r.rows[2]!.externalId);
  });

  it("gives the same ids when an overlapping file is imported again", () => {
    const a = readStatement(BANK, false, "chk").rows.map((x) => x.externalId);
    const b = readStatement(BANK, false, "chk").rows.map((x) => x.externalId);
    expect(b).toEqual(a);
  });

  it("finds nothing in a file that isn't a statement", () => {
    expect(readStatement("hello,world\n1,2", true).rows).toHaveLength(0);
  });
});
