import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../core/theme.dart';

class TelemetryLineChart extends StatelessWidget {
  final String title;
  final String unit;
  final List<double> values;
  final Color color;
  final double? targetMin;
  final double? targetMax;

  const TelemetryLineChart({
    super.key,
    required this.title,
    required this.unit,
    required this.values,
    required this.color,
    this.targetMin,
    this.targetMax,
  });

  @override
  Widget build(BuildContext context) {
    final hasData = values.isNotEmpty;
    final minVal = hasData ? values.reduce(math.min) : 0.0;
    final maxVal = hasData ? values.reduce(math.max) : 0.0;
    final avgVal =
        hasData ? values.reduce((a, b) => a + b) / values.length : 0.0;
    final latest = hasData ? values.last : 0.0;

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 14,
                  ),
                ),
                Text(
                  hasData ? '${latest.toStringAsFixed(1)} $unit' : '--',
                  style: TextStyle(
                    color: color,
                    fontWeight: FontWeight.w700,
                    fontSize: 14,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            SizedBox(
              height: 120,
              width: double.infinity,
              child: hasData && values.length >= 2
                  ? CustomPaint(
                      painter: _LineChartPainter(
                        values: values,
                        color: color,
                        targetMin: targetMin,
                        targetMax: targetMax,
                      ),
                    )
                  : const Center(
                      child: Text(
                        'Waiting for more telemetry samples...',
                        style: TextStyle(fontSize: 12, color: HydroTheme.textSubtle),
                      ),
                    ),
            ),
            if (hasData) ...[
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Min: ${minVal.toStringAsFixed(1)}',
                    style: const TextStyle(fontSize: 11, color: HydroTheme.textMuted),
                  ),
                  Text(
                    'Avg: ${avgVal.toStringAsFixed(1)}',
                    style: const TextStyle(fontSize: 11, color: HydroTheme.textMuted),
                  ),
                  Text(
                    'Max: ${maxVal.toStringAsFixed(1)}',
                    style: const TextStyle(fontSize: 11, color: HydroTheme.textMuted),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _LineChartPainter extends CustomPainter {
  final List<double> values;
  final Color color;
  final double? targetMin;
  final double? targetMax;

  _LineChartPainter({
    required this.values,
    required this.color,
    this.targetMin,
    this.targetMax,
  });

  @override
  void paint(Canvas canvas, Size size) {
    var minY = values.reduce(math.min);
    var maxY = values.reduce(math.max);
    if (targetMin != null) minY = math.min(minY, targetMin!);
    if (targetMax != null) maxY = math.max(maxY, targetMax!);
    if ((maxY - minY).abs() < 0.01) {
      minY -= 1;
      maxY += 1;
    } else {
      final pad = (maxY - minY) * 0.1;
      minY -= pad;
      maxY += pad;
    }

    double yFor(double v) =>
        size.height - ((v - minY) / (maxY - minY)) * size.height;

    // Subtle horizontal grid lines
    final gridPaint = Paint()
      ..color = Colors.black.withValues(alpha: 0.08)
      ..strokeWidth = 1;
    for (var i = 0; i <= 3; i++) {
      final y = size.height * (i / 3);
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    // Target band
    if (targetMin != null && targetMax != null) {
      final top = yFor(targetMax!);
      final bottom = yFor(targetMin!);
      final bandPaint = Paint()..color = color.withValues(alpha: 0.08);
      canvas.drawRect(
        Rect.fromLTRB(0, top, size.width, bottom),
        bandPaint,
      );
    }

    final path = Path();
    final fillPath = Path();
    final stepX = size.width / (values.length - 1);

    for (var i = 0; i < values.length; i++) {
      final x = i * stepX;
      final y = yFor(values[i]);
      if (i == 0) {
        path.moveTo(x, y);
        fillPath.moveTo(x, size.height);
        fillPath.lineTo(x, y);
      } else {
        path.lineTo(x, y);
        fillPath.lineTo(x, y);
      }
    }
    fillPath.lineTo(size.width, size.height);
    fillPath.close();

    final fillPaint = Paint()
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [
          color.withValues(alpha: 0.3),
          color.withValues(alpha: 0.0),
        ],
      ).createShader(Rect.fromLTWH(0, 0, size.width, size.height));
    canvas.drawPath(fillPath, fillPaint);

    final linePaint = Paint()
      ..color = color
      ..strokeWidth = 2.2
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(path, linePaint);
  }

  @override
  bool shouldRepaint(covariant _LineChartPainter oldDelegate) {
    return oldDelegate.values != values || oldDelegate.color != color;
  }
}
