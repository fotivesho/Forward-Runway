import { describe, expect, it } from "vitest";
import { niceName } from "./names";

describe("account names", () => {
  it("softens capitals from the bank", () => {
    expect(niceName("TOTAL CHECKING ••5468")).toBe("Total Checking ••5468");
    expect(niceName("CREDIT CARD ••8224")).toBe("Credit Card ••8224");
    expect(niceName("TD SIMPLE SAVINGS ••6885")).toBe("TD Simple Savings ••6885");
  });
  it("leaves names you typed alone", () => {
    expect(niceName("Wedding Fund ••8348")).toBe("Wedding Fund ••8348");
    expect(niceName("iPhone fund")).toBe("iPhone fund");
  });
});
