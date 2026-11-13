// Cash-flow entries are changes in money. A balance is a point-in-time stock,
// not income/expense. This is deterministic: model classification cannot override it.
const BALANCE=/ยอด(?:เงิน)?คงเหลือ|เงิน(?:สด)?คงเหลือ|ยอด(?:เงิน)?ในบัญชี|เงินในบัญชี(?:มี|เหลือ)?|ยอดเงิน(?:ที่)?มีอยู่|(?:มี|เหลือ)เงิน(?:เหลือ|อยู่)?|เงินเหลือ(?:อยู่)?|เหลือเงิน|(?:account\s+|remaining\s+|current\s+)?balance\b/i;
const MONEY=/\d[\d,]*(?:\.\d{1,2})?/;
const MOVEMENT=/โอน(?:เข้า|ออก|มา|ให้)|โอนเงิน|จ่าย|ซื้อ|ได้รับ|ได้เงิน|รับเงิน|ได้ทุน|รับทุน|ทุนการศึกษา|เงินเดือน|รายได้|ขายของ|ได้เงินคืน|ฝากเงิน|ถอนเงิน|เติมเงิน|ค่า(?:ใช้จ่าย|อาหาร|ข้าว|กาแฟ|เดินทาง|รถ|หอ|ไฟ|น้ำ|เน็ต|เรียน|รักษา|ยา|ของ)?|รายรับ|รายจ่าย|โอนออก|transfer(?:red)?|paid|received|spent/i;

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

/** Catches model misclassification even when its extracted quote omits the balance words. */
export function isBalanceTransaction(item, rawText = "") {
  const data = item?.data || {};
  const span = String(item?.evidence_span || "");
  const amount = Number(data.amount);
  const inSpan = balanceAmount(span);
  const inRaw = balanceAmount(rawText);
  if (Number.isFinite(inSpan) && inSpan === amount) return true;
  if (isBalanceEvidence(span) && !MOVEMENT.test(span)) return true;
  // A model can extract just a number or invent a cash-flow description;
  // trust the user's quoted evidence, not the model-generated description.
  if (isBalanceEvidence(rawText) && Number.isFinite(inRaw) && inRaw === amount && !MOVEMENT.test(span)) return true;
  return false;
}
