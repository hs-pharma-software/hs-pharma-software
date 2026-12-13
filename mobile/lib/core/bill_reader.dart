import 'models.dart';

/// One product row read off a photographed supplier bill, before it is matched.
class BillRow {
  BillRow({required this.text, required this.name, this.qty, this.rate, this.batch = '', this.expiry = '', this.figures = const []});
  final String text;

  /// The product words, strength included ("Panadol 500mg Tab").
  final String name;
  final double? qty;
  final double? rate;
  final String batch;

  /// YYYY-MM-DD, or empty.
  final String expiry;

  /// The bare numbers after the name, in the order they are on the bill.
  final List<double> figures;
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

/// Which figures are the quantity and the rate: quantity x rate = amount settles it.
({double? qty, double? rate}) _qtyRate(List<double> nums) {
  bool close(double a, double b) => (a - b).abs() <= 0.02 * (b.abs() + 1);
  for (var i = 0; i < nums.length; i++) {
    for (var j = i + 1; j < nums.length; j++) {
      if (nums[i] <= 0 || nums[j] <= 0 || nums[i] != nums[i].roundToDouble()) continue;
      for (var k = 0; k < nums.length; k++) {
        if (k != i && k != j && close(nums[i] * nums[j], nums[k])) return (qty: nums[i], rate: nums[j]);
      }
    }
  }
  return (qty: nums.isEmpty ? null : nums[0], rate: nums.length > 1 ? nums[1] : null);
}

/// Numbers in a name that carry no unit ("Risek 20"), pack sizes like 10x10 left out.
Set<double> _bareNumbers(String name) {
  final s = name.toLowerCase().replaceAll(_strengthRe, ' ').replaceAll(RegExp(r'\d+\s*[x*]\s*\d+(?:[x*]\s*\d+)?'), ' ');
  return {for (final m in RegExp(r'(?<![a-z\d.])\d+(?:\.\d+)?(?![a-z\d])').allMatches(s)) double.parse(m[0]!)};
}

Set<double> _strengthNumbers(String name) => {for (final m in _strengthRe.allMatches(name)) double.parse(m[1]!.replaceAll(',', '.'))};

/// The first figure of a row with a quantity and a rate after it may be the strength written without a unit.
double? _lead(List<double> figures) => figures.length >= 3 ? figures.first : null;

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
  for (var i = 0; i < tokens.length; i++) {
    final t = tokens[i];
    final clean = t.replaceAll(RegExp(r'^[^\w\u0001]+|[^\w\u0001%]+$'), '');
    if (clean.isEmpty) continue;
    if (_numRe.hasMatch(clean)) {
      // "Risek 20 Cap": a number before the dosage form is the strength.
      if (!inNumbers && nameParts.isNotEmpty && i + 1 < tokens.length && _forms.containsKey(tokens[i + 1].toLowerCase().replaceAll('.', ''))) {
        nameParts.add(clean);
        continue;
      }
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

  final f = _qtyRate(nums);
  return BillRow(text: raw, name: name, qty: f.qty, rate: f.rate, batch: batch, expiry: e.date, figures: nums);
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
double matchScore(String name, String candidate, {List<double> figures = const []}) {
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
  final bare = _bareNumbers(candidate);
  final lead = _lead(figures);
  // Every number the bill's row gives for its strength.
  final written = {..._bareNumbers(name), ..._strengthNumbers(name)};
  if (sa.isNotEmpty && sb.isNotEmpty) {
    score += sa.intersection(sb).isNotEmpty ? 0.25 : -0.25;
  } else if (bare.isNotEmpty) {
    if (bare.any((n) => written.contains(n) || n == lead)) {
      score += 0.25;
    } else if (written.isNotEmpty) {
      score -= 0.25;
    }
  } else if (sa.isEmpty && sb.isEmpty) {
    score += 0.1;
  } else if (sa.isEmpty && lead != null) {
    score += _strengthNumbers(candidate).contains(lead) ? 0.25 : 0;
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

  BillMatch get match => product == null ? BillMatch.none : (score >= 0.79 ? BillMatch.matched : BillMatch.check);
}

/// Ranks [found] against the bill row; the best is chosen when it is close enough to be worth showing.
BillItem rankMatches(BillRow row, List<ProductRow> found) {
  final scored = [for (final p in found) (p: p, s: matchScore(row.name, p.name, figures: row.figures))]..sort((a, b) => b.s.compareTo(a.s));
  final top = scored.where((x) => x.s >= 0.35).toList();
  // The strength read as a figure is taken out again, so the quantity is not "20" for Risek 20.
  if (top.isNotEmpty) {
    final lead = _lead(row.figures), chosen = top.first.p.name;
    if (lead != null && (_bareNumbers(chosen).contains(lead) || _strengthNumbers(chosen).contains(lead))) {
      final f = _qtyRate(row.figures.sublist(1));
      row = BillRow(text: row.text, name: row.name, qty: f.qty, rate: f.rate, batch: row.batch, expiry: row.expiry, figures: row.figures.sublist(1));
    }
  }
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
