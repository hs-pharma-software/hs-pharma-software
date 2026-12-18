/// A gold crown: five points with a jewel on each, drawn here so it looks the same on every phone.
library;

import 'package:material_ui/material_ui.dart';

class CrownIcon extends StatelessWidget {
  const CrownIcon({super.key, this.size = 30});
  final double size;

  @override
  Widget build(BuildContext context) => Semantics(label: 'Premium', child: SizedBox(width: size, height: size * 0.78, child: CustomPaint(painter: _CrownPainter())));
}

class _CrownPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    // Band at the bottom, three peaks above it.
    final body = Path()
      ..moveTo(w * 0.04, h * 0.92)
      ..lineTo(w * 0.0, h * 0.22)
      ..lineTo(w * 0.26, h * 0.52)
      ..lineTo(w * 0.5, h * 0.04)
      ..lineTo(w * 0.74, h * 0.52)
      ..lineTo(w * 1.0, h * 0.22)
      ..lineTo(w * 0.96, h * 0.92)
      ..close();
    final fill = Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFE082), Color(0xFFF2A900)]).createShader(Offset.zero & size);
    canvas.drawShadow(body, const Color(0x66000000), 1.5, false);
    canvas.drawPath(body, fill);
    canvas.drawPath(body, Paint()..style = PaintingStyle.stroke..strokeWidth = w * 0.035..strokeJoin = StrokeJoin.round..color = const Color(0xFF8A5A00));
    // The band.
    canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(w * 0.04, h * 0.76, w * 0.92, h * 0.2), Radius.circular(w * 0.04)), Paint()..color = const Color(0xFFD48A00));
    // Jewels on the three peaks.
    for (final (x, y, c) in [(0.5, 0.0, 0xFFE53935), (0.0, 0.18, 0xFF1E88E5), (1.0, 0.18, 0xFF1E88E5)]) {
      canvas.drawCircle(Offset(w * x.clamp(0.07, 0.93), h * y + h * 0.07), w * 0.07, Paint()..color = Color(c));
    }
    for (final x in [0.27, 0.5, 0.73]) {
      canvas.drawCircle(Offset(w * x, h * 0.86), w * 0.035, Paint()..color = const Color(0xFFFFF3C4));
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
