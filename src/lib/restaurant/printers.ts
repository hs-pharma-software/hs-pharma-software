/** Which printer this computer uses for what. Kept on the computer, because
 * printer names differ from one till to the next. "" is Windows' default
 * printer, so a shop with a single printer needs no setup. */
export interface RestPrinters {
  counter: string;
  kitchen: string;
  /** Also print the customer's slip when an order is sent to the kitchen. */
  customerSlip: boolean;
}

const KEY = "mavin-rest-printers";

export function restPrinters(): RestPrinters {
  let saved: Partial<RestPrinters> = {};
  try {
    saved = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<RestPrinters>;
  } catch { /* nothing saved, or storage unavailable */ }
  return {
    counter: typeof saved.counter === "string" ? saved.counter : "",
    kitchen: typeof saved.kitchen === "string" ? saved.kitchen : "",
    customerSlip: saved.customerSlip !== false,
  };
}

export function saveRestPrinters(p: RestPrinters) {
  try { window.localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
}
