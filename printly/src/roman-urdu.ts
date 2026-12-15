/**
 * Roman Urdu to Urdu letters, a word at a time ("kitab" -> کتاب). Common words come from a list;
 * other words are sounded out by rules, which gets most but not all spellings right, so the
 * writer can always correct a word afterwards. Capital letters pick the heavier sounds:
 * T D R are ٹ ڈ ڑ, S Z H are ص ض ح, N is ں, A is ع.
 */
const WORDS = `
hai:ہے ho:ہو hain:ہیں hoon:ہوں tha:تھا thi:تھی the:تھے hum:ہم main:میں mein:میں mai:میں tum:تم aap:آپ woh:وہ wo:وہ yeh:یہ ye:یہ
is:اس us:اس ka:کا ki:کی ke:کے ko:کو se:سے par:پر pe:پر ne:نے aur:اور ya:یا magar:مگر lekin:لیکن agar:اگر to:تو bhi:بھی hi:ہی
nahi:نہیں nahin:نہیں na:نہ kya:کیا kyun:کیوں kyon:کیوں kaun:کون kaise:کیسے kaisa:کیسا kaisi:کیسی kahan:کہاں kab:کب kitna:کتنا kitni:کتنی kitne:کتنے
yahan:یہاں wahan:وہاں abhi:ابھی ab:اب phir:پھر sab:سب kuch:کچھ koi:کوئی har:ہر bohat:بہت bahut:بہت zyada:زیادہ kam:کم bara:بڑا bari:بڑی chota:چھوٹا
acha:اچھا achha:اچھا achi:اچھی accha:اچھا bura:برا naya:نیا nai:نئی purana:پرانا sahi:صحیح galat:غلط theek:ٹھیک thik:ٹھیک
ek:ایک do:دو teen:تین char:چار panch:پانچ chhe:چھ saat:سات aath:آٹھ nau:نو das:دس sau:سو hazar:ہزار lakh:لاکھ
mera:میرا meri:میری mere:میرے tera:تیرا teri:تیری hamara:ہمارا hamari:ہماری tumhara:تمہارا tumhari:تمہاری aapka:آپ کا aapki:آپ کی aapke:آپ کے unka:ان کا
naam:نام nam:نام ghar:گھر gaon:گاؤں shehar:شہر mulk:ملک dukaan:دکان dukan:دکان kaam:کام kam:کام paisa:پیسہ paise:پیسے rupay:روپے rupaye:روپے
kitab:کتاب kitaab:کتاب qalam:قلم kagaz:کاغذ khat:خط likhna:لکھنا parhna:پڑھنا dekhna:دیکھنا sunna:سننا bolna:بولنا jana:جانا aana:آنا
karna:کرنا karo:کرو kar:کر kiya:کیا kiye:کیے karein:کریں karen:کریں kijiye:کیجیے dijiye:دیجیے lijiye:لیجیے dena:دینا lena:لینا
dost:دوست dosto:دوستو bhai:بھائی behan:بہن bahan:بہن walid:والد walida:والدہ beta:بیٹا beti:بیٹی biwi:بیوی shohar:شوہر
sahab:صاحب sahib:صاحب janab:جناب mohtaram:محترم mohtarma:محترمہ janaab:جناب shukriya:شکریہ meharbani:مہربانی maaf:معاف maafi:معافی
salam:سلام assalam:السلام alaikum:علیکم walaikum:وعلیکم khuda:خدا allah:اللہ hafiz:حافظ inshallah:ان شاء اللہ mashallah:ماشاء اللہ
aaj:آج kal:کل parson:پرسوں subah:صبح dopahar:دوپہر shaam:شام raat:رات din:دن hafta:ہفتہ mahina:مہینہ saal:سال waqt:وقت
pani:پانی khana:کھانا chai:چائے doodh:دودھ roti:روٹی chawal:چاول gosht:گوشت sabzi:سبزی phal:پھل
dawa:دوا dawai:دوائی dawa-khana:دوا خانہ doctor:ڈاکٹر hospital:ہسپتال bimar:بیمار bimari:بیماری sehat:صحت
bill:بل invoice:انوائس rasid:رسید hisab:حساب total:ٹوٹل qeemat:قیمت kimat:قیمت rate:ریٹ sale:سیل stock:اسٹاک
khushi:خوشی khush:خوش kheti:کھیتی school:اسکول doston:دوستوں mohabbat:محبت bachon:بچوں bachay:بچے bacha:بچہ bache:بچے kuchh:کچھ kahani:کہانی pakistan:پاکستان lahore:لاہور karachi:کراچی islamabad:اسلام آباد urdu:اردو english:انگلش
mujhe:مجھے tumhe:تمہیں humein:ہمیں usse:اس سے isse:اس سے isliye:اس لیے kyunke:کیونکہ kyunki:کیونکہ jab:جب tab:تب jo:جو jis:جس
chahiye:چاہیے chahta:چاہتا chahti:چاہتی sakta:سکتا sakti:سکتی sakte:سکتے raha:رہا rahi:رہی rahe:رہے gaya:گیا gayi:گئی gaye:گئے
hoga:ہوگا hogi:ہوگی honge:ہوں گے hota:ہوتا hoti:ہوتی hote:ہوتے liye:لیے lie:لیے sath:ساتھ saath:ساتھ baad:بعد pehle:پہلے peeche:پیچھے
`;
const DICT = new Map<string, string>();
for (const pair of WORDS.split(/\s+/)) {
  const i = pair.indexOf(":");
  if (i > 0) DICT.set(pair.slice(0, i), pair.slice(i + 1));
}

const CONSONANT: Record<string, string> = { b: "ب", p: "پ", t: "ت", j: "ج", d: "د", r: "ر", z: "ز", s: "س", f: "ف", q: "ق", k: "ک", g: "گ", l: "ل", m: "م", n: "ن", h: "ہ", c: "ک", x: "کس", v: "و", w: "و", T: "ٹ", D: "ڈ", R: "ڑ", S: "ص", Z: "ض", H: "ح", N: "ں", A: "ع" };
const DIGRAPH: Record<string, string> = { kh: "خ", gh: "غ", ch: "چ", sh: "ش", zh: "ژ", th: "تھ", ph: "پھ", bh: "بھ", jh: "جھ", dh: "دھ", chh: "چھ", ng: "نگ" };

function sound(word: string): string {
  let out = "";
  let i = 0;
  const w = word;
  while (i < w.length) {
    const rest = w.slice(i);
    const initial = i === 0;
    const low = rest.toLowerCase();
    const three = rest.slice(0, 3).toLowerCase(), two = rest.slice(0, 2).toLowerCase();
    // Heavy sounds typed in capitals keep their own letters.
    if (rest[0] >= "A" && rest[0] <= "Z" && CONSONANT[rest[0]]) { out += CONSONANT[rest[0]]; i++; if (low[1] === "h" && "TDR".includes(rest[0])) { out += "ھ"; i++; } continue; }
    if (DIGRAPH[three]) { out += DIGRAPH[three]; i += 3; continue; }
    if (DIGRAPH[two]) { out += DIGRAPH[two]; i += 2; continue; }
    const c = low[0];
    const next = low[1];
    if (c === "a") {
      if (two === "aa") { out += initial ? "آ" : "ا"; i += 2; continue; }
      if (two === "ai" || two === "ay") { out += i + 2 >= w.length ? "ے" : "ی"; i += 2; continue; }
      if (two === "au") { out += "او"; i += 2; continue; }
      if (initial) out += "ا";
      else if (i === w.length - 1) out += "ا";
      i++; continue;
    }
    if (c === "e") {
      if (two === "ee") { out += initial ? "ای" : "ی"; i += 2; continue; }
      if (initial) out += "ای";
      else out += i === w.length - 1 ? "ے" : "ی";
      i++; continue;
    }
    if (c === "i") {
      if (two === "ii") { out += "ی"; i += 2; continue; }
      if (initial) out += "ا";
      else if (i === w.length - 1) out += "ی";
      i++; continue;
    }
    if (c === "o") {
      if (two === "oo") { out += initial ? "او" : "و"; i += 2; continue; }
      if (two === "ou") { out += "او"; i += 2; continue; }
      out += initial ? "او" : "و";
      i++; continue;
    }
    if (c === "u") {
      if (two === "uu") { out += initial ? "او" : "و"; i += 2; continue; }
      if (initial) out += "ا";
      else if (i === w.length - 1) out += "و";
      i++; continue;
    }
    if (c === "y") { out += "ی"; i++; continue; }
    if (c === "h") { out += "ہ"; i++; continue; }
    if (c === "c") { out += next && "ei".includes(next) ? "س" : "ک"; i++; continue; }
    if (c === next && CONSONANT[c]) { i++; continue; } // a doubled letter is written once
    if (CONSONANT[c]) { out += CONSONANT[c]; i++; continue; }
    out += rest[0];
    i++;
  }
  return out;
}

const MARKS: Record<string, string> = { ",": "،", "?": "؟", ";": "؛", ".": "۔" };

/** Urdu for a Roman word, or the word itself when it has no letters to convert. */
export function toUrdu(word: string): string {
  if (!/^[A-Za-z'-]+$/.test(word)) return word;
  const known = DICT.get(word.toLowerCase());
  return known ?? sound(word.replace(/['-]/g, ""));
}

/** The Urdu mark for a punctuation key typed after an Urdu word. */
export const urduMark = (key: string) => MARKS[key] ?? key;
