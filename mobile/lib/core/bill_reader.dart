import 'models.dart';

/// One product row read off a photographed supplier bill, before it is matched.
class BillRow {
  BillRow({required this.text, required this.name, this.qty, this.rate, this.batch = '', this.expiry = ''});
  final String text;

  /// The product words, strength included ("Panadol 500mg Tab").
  final String name;
  final double? qty;
  final double? rate;
  final String batch;

  /// YYYY-MM-DD, or empty.
  final String expiry;
}

final _strengthRe = RegExp(r'(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|ug|gm|g|ml|iu|%|kg|l)\b', caseSensitive: false);
final _numRe = RegExp(r'^\d+(?:[.,]\d+)?$');
const _skipWords = [
  'total', 'subtotal', 'sub total', 'invoice', 'date', 'discount', 'tax', 'gst', 'ntn', 'phone', 'address', 'customer', 'page', 'amount', 'balance', 'received', 'payable', 'net', 'qty', 'description', 'particulars', 'signature', 'thank',
];
const _months = {'jan': 1, 'feb': 2, 'mar': 3, 'apr': 4, 'may': 5, 'jun': 6, 'jul': 7, 'aug': 8, 'sep': 9, 'oct': 10, 'nov': 11, 'dec': 12};

String _ymd(int y, int m, [int? d]) {
  if (y < 100) y += 2000;
  final last = DateTime(y, m + 1, 0).day;
  final day = (d == null || d > last) ? last : d;
  return '${y.toString().padLeft(4, '0')}-${m.toString().padLeft(2, '0')}-${day.toString().padLeft(2, '0')}';
}

/// An expiry written on a bill (dd/mm/yyyy, mm/yy, mm-yyyy, Mar-27, Mar 2027) as YYYY-MM-DD plus the text left over.
({String date, String rest}) takeExpiry(String s) {
  var m = RegExp(r'\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b').firstMatch(s);
  if (m != null) {
    final a = int.parse(m[1]!), b = int.parse(m[2]!), y = int.parse(m[3]!);
    // Day first, as bills here write it; month first only when the day cannot be read as a month.
    final month = b <= 12 ? b : a;
    final day = b <= 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return (date: _ymd(y, month, day), rest: s.replaceRange(m.start, m.end, ' '));
  }
  m = RegExp(r'\b(0?[1-9]|1[0-2])\s*[\/\-.]\s*(\d{4}|\d{2})\b').firstMatch(s);
  if (m != null) return (date: _ymd(int.parse(m[2]!), int.parse(m[1]!)), rest: s.replaceRange(m.start, m.end, ' '));
  m = RegExp(r'\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-\/.,]*(\d{4}|\d{2})\b', caseSensitive: false).firstMatch(s);
  if (m != null) return (date: _ymd(int.parse(m[2]!), _months[m[1]!.toLowerCase()]!), rest: s.replaceRange(m.start, m.end, ' '));
  return (date: '', rest: s);
}

double? _n(String s) => double.tryParse(s.replaceAll(',', '.').replaceAll(RegExp(r'[^0-9.]'), ''));

/// Reads one line of text from a bill; null when it does not look like a product row.
BillRow? parseBillRow(String raw) {
  var s = raw.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (s.length < 5) return null;
  final low = s.toLowerCase();
  if (RegExp('^(?:${_skipWords.join('|')})\\b').hasMatch(low) || RegExp(r'\b(?:total|payable)\b').hasMatch(low)) return null;

  final e = takeExpiry(s);
  s = e.rest;

  // Batch: after a label, else a token mixing letters and digits that is not a strength.
  var batch = '';
  final lab = RegExp(r'\b(?:batch|b\.?\s?no|lot)\s*[:#.\-]*\s*([A-Za-z0-9\-]{3,})', caseSensitive: false).firstMatch(s);
  if (lab != null) {
    batch = lab[1]!.toUpperCase();
    s = s.replaceRange(lab.start, lab.end, ' ');
  }

  // Protect strengths: they belong to the name, not to the numbers.
  final strengths = <String>[];
  s = s.replaceAllMapped(_strengthRe, (m) {
    strengths.add(m[0]!);
    return '\u0001${strengths.length - 1}\u0001';
  });

  final tokens = s.split(' ').where((t) => t.isNotEmpty).toList();
  final nameParts = <String>[];
  final nums = <double>[];
  var inNumbers = false;
  for (final t in tokens) {
    final clean = t.replaceAll(RegExp(r'^[^\w\u0001]+|[^\w\u0001%]+$'), '');
    if (clean.isEmpty) continue;
    if (_numRe.hasMatch(clean)) {
      // A bare number right after the name words starts the figures.
      if (nameParts.isNotEmpty) inNumbers = true;
      final v = _n(clean);
      if (v != null && inNumbers) nums.add(v);
      continue;
    }
    if (batch.isEmpty && inNumbers && RegExp(r'^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9\-]{4,14}$').hasMatch(clean)) {
      batch = clean.toUpperCase();
      continue;
    }
    if (!inNumbers) nameParts.add(clean);
  }
  var name = nameParts.join(' ').replaceAllMapped(RegExp('\u0001(\\d+)\u0001'), (m) => strengths[int.parse(m[1]!)]).replaceAll(RegExp(r'^\W*\d+\W+'), '').trim();
  if (RegExp(r'[A-Za-z]').allMatches(name).length < 3) return null;
  if (nums.isEmpty && e.date.isEmpty) return null;

  // quantity x rate = amount settles which figure is which.
  double? qty, rate;
  bool close(double a, double b) => (a - b).abs() <= 0.02 * (b.abs() + 1);
  for (var i = 0; i < nums.length && qty == null; i++) {
    for (var j = 0; j < nums.length && qty == null; j++) {
      if (i == j) continue;
      for (var k = 0; k < nums.length; k++) {
        if (k == i || k == j) continue;
        if (nums[i] > 0 && nums[j] > 0 && close(nums[i] * nums[j], nums[k]) && nums[i] == nums[i].roundToDouble() && i < j) {
          qty = nums[i];
          rate = nums[j];
          break;
        }
      }
    }
  }
  if (qty == null && nums.isNotEmpty) {
    qty = nums[0];
    if (nums.length > 1) rate = nums[1];
  }
  return BillRow(text: raw, name: name, qty: qty, rate: rate, batch: batch, expiry: e.date);
}

/// A strength as milligrams / millilitres ("0.5 g" = "500 mg") so "500mg" and "0.5g" agree.
String _normStrength(String num, String unit) {
  var v = double.tryParse(num.replaceAll(',', '.')) ?? 0;
  var u = unit.toLowerCase();
  if (u == 'g' || u == 'gm') {
    v *= 1000;
    u = 'mg';
  } else if (u == 'µg' || u == 'ug' || u == 'mcg') {
    u = 'mcg';
  } else if (u == 'l') {
    v *= 1000;
    u = 'ml';
  }
  return '${v == v.roundToDouble() ? v.round() : v}$u';
}

Set<String> strengthsOf(String name) => {for (final m in _strengthRe.allMatches(name)) _normStrength(m[1]!, m[2]!)};

const _forms = {
  'tab': 'tab', 'tabs': 'tab', 'tablet': 'tab', 'tablets': 'tab',
  'cap': 'cap', 'caps': 'cap', 'capsule': 'cap', 'capsules': 'cap',
  'syp': 'syp', 'syrup': 'syp', 'susp': 'syp', 'suspension': 'syp',
  'inj': 'inj', 'injection': 'inj', 'amp': 'inj', 'vial': 'inj',
  'cream': 'cream', 'oint': 'cream', 'ointment': 'cream', 'gel': 'cream',
  'drops': 'drop', 'drop': 'drop', 'sachet': 'sach', 'sach': 'sach',
};

/// The words that name the product (no strengths, no forms, no pack sizes).
List<String> nameWords(String name) {
  final s = name.toLowerCase().replaceAll(_strengthRe, ' ');
  return [
    for (final w in s.split(RegExp(r'[^a-z0-9]+')))
      if (w.length >= 2 && !_forms.containsKey(w) && !RegExp(r'^\d+$').hasMatch(w) && !const {'of', 'the', 'pack', 'box', 'pcs', 'x', 'and'}.contains(w)) w,
  ];
}

String? formOf(String name) {
  for (final w in name.toLowerCase().split(RegExp(r'[^a-z]+'))) {
    final f = _forms[w];
    if (f != null) return f;
  }
  return null;
}

/// 0 to 1: how well [p] fits the bill's [name] (words, strength, dosage form).
double matchScore(String name, String candidate) {
  final a = nameWords(name), b = nameWords(candidate);
  if (a.isEmpty || b.isEmpty) return 0;
  // A word matches when equal or one starts the other (a bill's "Amoxil" vs "Amoxicillin"), at 4+ letters.
  bool same(String x, String y) => x == y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)));
  var hit = 0;
  for (final w in a) {
    if (b.any((x) => same(w, x))) hit++;
  }
  var words = hit / a.length;
  // Extra words on the product's side lower it a little (a different product of the same brand).
  final extra = b.where((x) => !a.any((w) => same(w, x))).length;
  words -= 0.06 * extra;
  var score = words * 0.7;
  final sa = strengthsOf(name), sb = strengthsOf(candidate);
  if (sa.isNotEmpty && sb.isNotEmpty) {
    score += sa.intersection(sb).isNotEmpty ? 0.25 : -0.25;
  } else if (sa.isEmpty && sb.isEmpty) {
    score += 0.1;
  }
  final fa = formOf(name), fb = formOf(candidate);
  if (fa != null && fb != null) score += fa == fb ? 0.05 : -0.1;
  return score.clamp(0.0, 1.0);
}

enum BillMatch { matched, check, none }

class BillItem {
  BillItem(this.row, {this.product, this.options = const [], this.score = 0});
  final BillRow row;
  ProductRow? product;

  /// Other products that could be it, best first.
  List<ProductRow> options;
  double score;

  BillMatch get match => product == null ? BillMatch.none : (score >= 0.8 ? BillMatch.matched : BillMatch.check);
}

/// Ranks [found] against the bill row; the best is chosen when it is close enough to be worth showing.
BillItem rankMatches(BillRow row, List<ProductRow> found) {
  final scored = [for (final p in found) (p: p, s: matchScore(row.name, p.name))]..sort((a, b) => b.s.compareTo(a.s));
  final top = scored.where((x) => x.s >= 0.35).toList();
  return BillItem(
    row,
    product: top.isEmpty ? null : top.first.p,
    score: top.isEmpty ? 0 : top.first.s,
    options: [for (final x in scored.take(6)) x.p],
  );
}

/// Words to ask the product search with: the first name word, else the longest.
List<String> searchTerms(String name) {
  final w = nameWords(name);
  if (w.isEmpty) return const [];
  final longest = ([...w]..sort((a, b) => b.length.compareTo(a.length))).first;
  return {w.first, if (longest != w.first) longest}.toList();
}
