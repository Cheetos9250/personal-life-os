// Cash-flow entries are changes in money. A balance is a point-in-time stock,
// not income/expense. This is deterministic: model classification cannot override it.
const BALANCE=/ยอด(?:เงิน)?คงเหลือ|เงิน(?:สด)?คงเหลือ|ยอด(?:เงิน)?ในบัญชี|เงินในบัญชี(?:มี|เหลือ)?|ยอดเงิน(?:ที่)?มีอยู่|(?:มี|เหลือ)เงิน(?:เหลือ|อยู่)?|เงินเหลือ(?:อยู่)?|เหลือเงิน|(?:account\s+|remaining\s+|current\s+)?balance\b/i;
const MONEY=/\d[\d,]*(?:\.\d{1,2})?/;
const MOVEMENT=/โอน(?:เข้า|ออก|มา|ให้)|โอนเงิน|จ่าย|ซื้อ|ได้รับ|ได้เงิน|รับเงิน|ฝากเงิน|ถอนเงิน|เติมเงิน|ค่าใช้จ่าย|รายรับ|รายจ่าย|โอนออก|transfer(?:red)?|paid|received|spent/i;

/** Recognize a financial balance assertion; does not infer account/currency. */
export function balanceAmount(text) {
  const s=String(text||"");
  const match=BALANCE.exec(s);
  if(!match)return null;
  const amount=s.slice(match.index+match[0].length).match(MONEY);
  return amount ? Number(amount[0].replace(/,/g,"")) : null;
}
export function isBalanceEvidence(text) {
  return BALANCE.test(String(text||""));
}
export function isStandaloneBalanceSnapshot(text) {
  const s=String(text||"");
  return isBalanceEvidence(s) && balanceAmount(s)!==null && !MOVEMENT.test(s);
}
