import 'package:flutter_test/flutter_test.dart';
import 'package:mavin_business/core/bill_reader.dart';
import 'package:mavin_business/core/models.dart';

ProductRow p(String id, String name) => ProductRow(id: id, name: name, qty: 5, salePrice: 10);

void main() {
  test('reads name, quantity, rate, batch and expiry from a row', () {
    final r = parseBillRow('Panadol 500mg Tab 20 85.50 1710.00 AB1234 12/2027')!;
    expect(r.name, 'Panadol 500mg Tab');
    expect(r.qty, 20);
    expect(r.rate, 85.5);
    expect(r.batch, 'AB1234');
    expect(r.expiry, '2027-12-31');
  });

  test('quantity x rate = amount picks the figures', () {
    final r = parseBillRow('1 Augmentin 625mg Tab 3 450 1350')!;
    expect(r.name, 'Augmentin 625mg Tab');
    expect(r.qty, 3);
    expect(r.rate, 450);
  });

  test('expiry formats', () {
    expect(takeExpiry('x 03/27').date, '2027-03-31');
    expect(takeExpiry('x 15/06/2028').date, '2028-06-15');
    expect(takeExpiry('x Mar-27').date, '2027-03-31');
    expect(takeExpiry('x nothing').date, '');
  });

  test('headers and totals are not products', () {
    expect(parseBillRow('Total 12,500.00'), isNull);
    expect(parseBillRow('Invoice No 4521'), isNull);
    expect(parseBillRow('Net Payable 11000'), isNull);
  });

  test('strength decides between products of one brand', () {
    final row = parseBillRow('Panadol 500mg Tab 20 85.50')!;
    final it = rankMatches(row, [p('1', 'Panadol 250mg Tablet'), p('2', 'Panadol 500mg Tablet'), p('3', 'Panadol Extra 500mg Tablet')]);
    expect(it.product!.id, '2');
    expect(it.match, BillMatch.matched);
  });

  test('0.5 g agrees with 500 mg; weak guesses are marked Check and unrelated ones Not found', () {
    expect(strengthsOf('Amoxil 0.5g Cap'), strengthsOf('Amoxil 500mg Cap'));
    final weak = rankMatches(parseBillRow('Brufen 400mg Tab 10 30')!, [p('1', 'Brufen Syrup 100mg')]);
    expect(weak.match, isNot(BillMatch.matched));
    final none = rankMatches(parseBillRow('Zyrtec 10mg Tab 10 30')!, [p('1', 'Panadol 500mg Tablet')]);
    expect(none.match, BillMatch.none);
  });

  test('search terms', () {
    expect(searchTerms('Panadol 500mg Tab'), ['panadol']);
  });

  test('a strength written without a unit tells products apart and is not taken as the quantity', () {
    final list = [p('1', 'Risek 20'), p('2', 'Risek 40')];
    final a = rankMatches(parseBillRow('Risek 40 12 700')!, [...list]);
    final b = rankMatches(parseBillRow('Risek 20 12 430 5160')!, list);
    expect([b.product!.id, b.match, b.row.qty, b.row.rate], ['1', BillMatch.matched, 12, 430]);
    expect([a.product!.id, a.row.qty, a.row.rate], ['2', 12, 700]);
    final c = rankMatches(parseBillRow('Risek 40 Cap 12 700')!, list);
    expect([c.product!.id, c.match, c.row.qty], ['2', BillMatch.matched, 12]);
    // No strength on the bill: the user is asked to check.
    expect(rankMatches(parseBillRow('Risek 12 430')!, list).match, BillMatch.check);
  });
}
