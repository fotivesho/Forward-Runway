/** "CREDIT CARD ••8224 statement payment" reads better as "Card ••8224: statement payment". */
export const tidyLabel = (label: string) => label.replace(/^CREDIT CARD\s*/i, "Card ").replace(/^(Card ••\d{4})\s+/, "$1: ");
