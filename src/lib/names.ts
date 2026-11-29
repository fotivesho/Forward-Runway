/** Short acronyms banks use that should stay in capitals. */
const KEEP = new Set(["TD", "CD", "HSA", "FSA", "IRA", "PNC", "BOA", "USAA", "HYSA", "ATM", "BBVA", "HELOC", "SAFE", "NFCU", "BMO", "US", "USA", "N.A.", "NA"]);

/**
 * Bank names often arrive in capitals ("TOTAL CHECKING ••5468"); show them as "Total Checking ••5468".
 * Names you typed with any lowercase letter are left exactly as they are.
 */
export function niceName(name: string): string {
  if (!/[A-Z]{3}/.test(name) || name !== name.toUpperCase()) return name;
  return name
    .split(/(\s+)/)
    .map((w) => (/^\s+$/.test(w) || KEEP.has(w) || !/[A-Z]/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()))
    .join("");
}
