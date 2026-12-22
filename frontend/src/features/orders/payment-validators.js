export const DEMO_BANKS = ["SBI", "HDFC", "ICICI", "Axis", "Canara", "Union Bank", "Other"];
export const UPI_APPS = ["GPay", "PhonePe", "Paytm", "BHIM"];
export const UPI_ID_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/;

export function isValidUpiId(value) {
  return UPI_ID_REGEX.test(String(value || "").trim());
}

export function stripCardNumber(value) {
  return String(value || "").replace(/\D/g, "");
}

export function formatCardNumber(value) {
  const digits = stripCardNumber(value).slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function luhnValid(cardNumber) {
  const digits = stripCardNumber(cardNumber);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

export function isFutureExpiry(mmYy, now = new Date()) {
  const match = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(String(mmYy || "").trim());
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  return year > currentYear || (year === currentYear && month >= currentMonth);
}

export function isValidCvv(value) {
  return /^\d{3,4}$/.test(String(value || "").trim());
}

export function isValidMpin(value) {
  return /^\d{4}$/.test(String(value || "").trim());
}

export function isValidOtp(value) {
  return /^\d{4}$/.test(String(value || "").trim());
}

export const PAYMENT_STATUS_META = {
  unpaid: { label: "Unpaid", tone: "bg-slate-100 text-slate-700" },
  pay_at_nursery: { label: "Pay at nursery", tone: "bg-blue-50 text-blue-800" },
  pending_cod: { label: "Pay at nursery", tone: "bg-blue-50 text-blue-800" },
  processing: { label: "Processing", tone: "bg-amber-50 text-amber-800" },
  paid: { label: "Paid online", tone: "bg-[#d8edda] text-[#0A5030]" },
  failed: { label: "Failed", tone: "bg-red-100 text-red-800" },
  refunded: { label: "Refunded", tone: "bg-amber-100 text-amber-800" },
};

export function getPaymentBadge(order) {
  const status = order?.payment_status || "unpaid";
  if (status === "paid" && ["pay_at_nursery", "cod"].includes(order?.payment_method)) {
    return { label: "Paid (Cash/Nursery)", tone: "bg-[#d8edda] text-[#0A5030]" };
  }
  return PAYMENT_STATUS_META[status] || { label: status, tone: "bg-slate-100 text-slate-700" };
}
