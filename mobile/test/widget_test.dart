import 'package:flutter_test/flutter_test.dart';
import 'package:dengitree_mobile/main.dart';

void main() {
  test('resolveAppUrl returns a non-empty http(s) URL', () {
    final url = resolveAppUrl();
    expect(url.startsWith('http'), isTrue);
  });
}
