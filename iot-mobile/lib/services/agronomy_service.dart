import 'dart:math' as math;
import '../models/models.dart';

class VpdResult {
  final double vpdKpa;
  final double airVpdKpa;
  final double svpKpa;
  final String status; // optimal | warning | danger
  final String zoneLabel;
  final String recommendation;

  const VpdResult({
    required this.vpdKpa,
    required this.airVpdKpa,
    required this.svpKpa,
    required this.status,
    required this.zoneLabel,
    required this.recommendation,
  });
}

class DoSaturationResult {
  final double saturationMgL;
  final int saturationPct;
  final String pythiumRisk; // low | elevated | high
  final String note;

  const DoSaturationResult({
    required this.saturationMgL,
    required this.saturationPct,
    required this.pythiumRisk,
    required this.note,
  });
}

class AgronomyService {
  static double _round2(double value) => (value * 100).round() / 100.0;

  static VpdResult calculateVpd(
    double ambientTempC,
    double humidityPct, {
    double leafTempOffsetC = -1.5,
  }) {
    final safeRh = humidityPct.clamp(1.0, 100.0);
    final svpAir =
        0.61078 * math.exp((17.27 * ambientTempC) / (ambientTempC + 237.3));
    final leafTempC = ambientTempC + leafTempOffsetC;
    final svpLeaf =
        0.61078 * math.exp((17.27 * leafTempC) / (leafTempC + 237.3));
    final avpAir = svpAir * (safeRh / 100.0);

    final airVpdKpa = math.max(0.0, _round2(svpAir - avpAir));
    final vpdKpa = math.max(0.0, _round2(svpLeaf - avpAir));
    final svpKpa = _round2(svpAir);

    if (vpdKpa < 0.4) {
      return VpdResult(
        vpdKpa: vpdKpa,
        airVpdKpa: airVpdKpa,
        svpKpa: svpKpa,
        status: 'danger',
        zoneLabel: 'Condensation & Fungal Risk',
        recommendation:
            'VPD too low (<0.4 kPa): Engage HAF fans or exhaust to prevent Botrytis and calcium deficiency.',
      );
    }
    if (vpdKpa < 0.8) {
      return VpdResult(
        vpdKpa: vpdKpa,
        airVpdKpa: airVpdKpa,
        svpKpa: svpKpa,
        status: 'optimal',
        zoneLabel: 'Propagation & Early Vegetative',
        recommendation:
            'Gentle transpiration (0.4–0.8 kPa): Ideal for seedlings, clones, and young leafy greens.',
      );
    }
    if (vpdKpa <= 1.2) {
      return VpdResult(
        vpdKpa: vpdKpa,
        airVpdKpa: airVpdKpa,
        svpKpa: svpKpa,
        status: 'optimal',
        zoneLabel: 'Peak Vegetative Growth',
        recommendation:
            'Optimal stomatal conductance (0.8–1.2 kPa): Maximizes CO2 uptake and calcium transport.',
      );
    }
    if (vpdKpa <= 1.6) {
      return VpdResult(
        vpdKpa: vpdKpa,
        airVpdKpa: airVpdKpa,
        svpKpa: svpKpa,
        status: 'warning',
        zoneLabel: 'Generative / High Transpiration',
        recommendation:
            'Strong generative pull (1.2–1.6 kPa): Suitable for fruiting tomatoes/peppers; increase fertigation pulse frequency.',
      );
    }
    return VpdResult(
      vpdKpa: vpdKpa,
      airVpdKpa: airVpdKpa,
      svpKpa: svpKpa,
      status: 'danger',
      zoneLabel: 'Stomatal Closure & BER Stress',
      recommendation:
          'VPD critical (>1.6 kPa): Deploy shade net or evaporative cooling to prevent tipburn and Blossom-End Rot.',
    );
  }

  static double tdsToEc(double tdsPpm, {double scale = 500}) {
    if (tdsPpm <= 0 || scale <= 0) return 0;
    return _round2(tdsPpm / scale);
  }

  static DoSaturationResult calculateDoSaturation(
    double waterTempC,
    double doMgL,
  ) {
    final t = waterTempC.clamp(0.0, 40.0);
    final sat = _round2(
      14.62 - 0.3898 * t + 0.006969 * t * t - 0.00005897 * t * t * t,
    );
    final pct = sat > 0 ? ((doMgL / sat) * 100).round() : 0;

    if (t > 24 || doMgL < 4.5) {
      return DoSaturationResult(
        saturationMgL: sat,
        saturationPct: pct,
        pythiumRisk: 'high',
        note: 'High Pythium root-rot risk: Cool reservoir below 22°C and maximize aeration.',
      );
    }
    if (t > 22 || doMgL < 6.0) {
      return DoSaturationResult(
        saturationMgL: sat,
        saturationPct: pct,
        pythiumRisk: 'elevated',
        note: 'Watch root oxygenation: Maintain DO > 6.0 mg/L as reservoir warms.',
      );
    }
    return DoSaturationResult(
      saturationMgL: sat,
      saturationPct: pct,
      pythiumRisk: 'low',
      note: 'Aerobic root zone nominal; low pathogen pressure.',
    );
  }

  static const Map<String, String> systemTypeLabels = {
    'NFT': 'NFT (Nutrient Film Technique)',
    'DWC': 'DWC / RDWC (Deep Water Culture)',
    'DUTCH_BUCKET': 'Dutch Buckets (Bato Substrate)',
    'DRIP': 'Drip Fertigation (Coco / Perlite)',
    'AEROPONICS': 'High-Pressure Aeroponics',
    'POLYHOUSE': 'Polyhouse Climate & Multi-Zone',
  };

  static const List<CropProfile> cropProfiles = [
    CropProfile(
      id: 'butterhead-lettuce',
      name: 'Butterhead Lettuce',
      cultivarExample: 'Rex / Salanova (NFT & DWC)',
      category: 'Leafy Greens',
      recommendedSystems: ['NFT', 'DWC'],
      description:
          'Fast-cycle leafy green sensitive to tipburn; thrives in cool, well-oxygenated reservoirs with moderate EC.',
      stages: [
        CropStageRecipe(
          stage: 'Seedling',
          ecMin: 0.6,
          ecMax: 1.0,
          tdsMin: 300,
          tdsMax: 500,
          phMin: 5.6,
          phMax: 6.0,
          tempMin: 18.0,
          tempMax: 21.0,
          humidityMin: 65,
          humidityMax: 78,
          waterLevelMin: 70,
          vpdMin: 0.5,
          vpdMax: 0.8,
          dliRange: '10–14 mol/m²/d',
          fertigationStrategy: 'Continuous shallow NFT film (1.5 L/min/channel).',
        ),
        CropStageRecipe(
          stage: 'Vegetative',
          ecMin: 1.2,
          ecMax: 1.6,
          tdsMin: 600,
          tdsMax: 800,
          phMin: 5.6,
          phMax: 6.1,
          tempMin: 18.0,
          tempMax: 21.0,
          humidityMin: 55,
          humidityMax: 70,
          waterLevelMin: 75,
          vpdMin: 0.7,
          vpdMax: 1.0,
          dliRange: '14–17 mol/m²/d',
          fertigationStrategy: 'Keep DO > 7 mg/L and gentle HAF breeze to eliminate tipburn.',
        ),
        CropStageRecipe(
          stage: 'Harvest',
          ecMin: 1.0,
          ecMax: 1.4,
          tdsMin: 500,
          tdsMax: 700,
          phMin: 5.7,
          phMax: 6.2,
          tempMin: 17.0,
          tempMax: 20.0,
          humidityMin: 55,
          humidityMax: 68,
          waterLevelMin: 75,
          vpdMin: 0.8,
          vpdMax: 1.0,
          dliRange: '14–16 mol/m²/d',
          fertigationStrategy: 'Slightly lower EC in final 3 days for crisp, sweet leaves.',
        ),
      ],
    ),
    CropProfile(
      id: 'sweet-basil',
      name: 'Sweet Genovese Basil',
      cultivarExample: 'Genovese / Prospera (NFT / DWC)',
      category: 'Culinary Herbs',
      recommendedSystems: ['NFT', 'DWC', 'AEROPONICS'],
      description:
          'Aromatic warm-season culinary herb that rewards warmer air temperatures and balanced EC with dense essential oils.',
      stages: [
        CropStageRecipe(
          stage: 'Seedling',
          ecMin: 0.8,
          ecMax: 1.2,
          tdsMin: 400,
          tdsMax: 600,
          phMin: 5.6,
          phMax: 6.2,
          tempMin: 20.0,
          tempMax: 23.0,
          humidityMin: 65,
          humidityMax: 75,
          waterLevelMin: 70,
          vpdMin: 0.6,
          vpdMax: 0.9,
          dliRange: '12–16 mol/m²/d',
          fertigationStrategy: 'Avoid cold water (<18°C); maintain steady root oxygenation.',
        ),
        CropStageRecipe(
          stage: 'Vegetative',
          ecMin: 1.4,
          ecMax: 2.0,
          tdsMin: 700,
          tdsMax: 1000,
          phMin: 5.5,
          phMax: 6.2,
          tempMin: 20.0,
          tempMax: 24.0,
          humidityMin: 55,
          humidityMax: 68,
          waterLevelMin: 75,
          vpdMin: 0.8,
          vpdMax: 1.2,
          dliRange: '16–22 mol/m²/d',
          fertigationStrategy: 'Pinch apical tips early; sustain steady Ca/Mg and high airflow.',
        ),
      ],
    ),
    CropProfile(
      id: 'tomato-indeterminate',
      name: 'Indeterminate Vine Tomato',
      cultivarExample: 'Beefsteak / Cherry Vine (Polyhouse)',
      category: 'Vine Fruiting',
      recommendedSystems: ['DUTCH_BUCKET', 'POLYHOUSE', 'DRIP'],
      description:
          'High-wire polyhouse vine crop grown in perlite/coco Dutch Buckets with generative EC steering.',
      stages: [
        CropStageRecipe(
          stage: 'Seedling',
          ecMin: 1.2,
          ecMax: 1.5,
          tdsMin: 600,
          tdsMax: 750,
          phMin: 5.5,
          phMax: 5.9,
          tempMin: 20.0,
          tempMax: 22.0,
          humidityMin: 65,
          humidityMax: 78,
          waterLevelMin: 65,
          vpdMin: 0.6,
          vpdMax: 0.85,
          dliRange: '14–18 mol/m²/d',
          fertigationStrategy: 'Light vegetative pulses maintaining 60–65% substrate VWC.',
        ),
        CropStageRecipe(
          stage: 'Vegetative',
          ecMin: 1.8,
          ecMax: 2.2,
          tdsMin: 900,
          tdsMax: 1100,
          phMin: 5.6,
          phMax: 6.0,
          tempMin: 19.0,
          tempMax: 22.0,
          humidityMin: 60,
          humidityMax: 72,
          waterLevelMin: 70,
          vpdMin: 0.8,
          vpdMax: 1.1,
          dliRange: '20–25 mol/m²/d',
          fertigationStrategy: '4–6 daytime pulses; target 15% leachate drain.',
        ),
        CropStageRecipe(
          stage: 'Flowering',
          ecMin: 2.2,
          ecMax: 2.8,
          tdsMin: 1100,
          tdsMax: 1400,
          phMin: 5.6,
          phMax: 6.0,
          tempMin: 19.0,
          tempMax: 22.0,
          humidityMin: 55,
          humidityMax: 68,
          waterLevelMin: 70,
          vpdMin: 1.0,
          vpdMax: 1.3,
          dliRange: '24–30 mol/m²/d',
          fertigationStrategy: 'P1/P2/P3 steering with 15–20% overnight dry-back.',
        ),
        CropStageRecipe(
          stage: 'Fruiting',
          ecMin: 2.8,
          ecMax: 3.6,
          tdsMin: 1400,
          tdsMax: 1800,
          phMin: 5.7,
          phMax: 6.2,
          tempMin: 19.0,
          tempMax: 22.0,
          humidityMin: 52,
          humidityMax: 66,
          waterLevelMin: 75,
          vpdMin: 1.1,
          vpdMax: 1.5,
          dliRange: '25–35 mol/m²/d',
          fertigationStrategy: '8–12 pulses/day targeting 20–25% runoff; boost K:N for Brix.',
        ),
      ],
    ),
    CropProfile(
      id: 'bell-pepper-capsicum',
      name: 'Polyhouse Bell Pepper',
      cultivarExample: 'Red / Yellow Sweet Capsicum',
      category: 'Vine Fruiting',
      recommendedSystems: ['DUTCH_BUCKET', 'POLYHOUSE', 'DRIP'],
      description:
          'High-value greenhouse capsicum requiring stable root temperatures and calcium-rich fertigation.',
      stages: [
        CropStageRecipe(
          stage: 'Vegetative',
          ecMin: 1.6,
          ecMax: 2.0,
          tdsMin: 800,
          tdsMax: 1000,
          phMin: 5.6,
          phMax: 6.0,
          tempMin: 20.0,
          tempMax: 23.0,
          humidityMin: 60,
          humidityMax: 72,
          waterLevelMin: 70,
          vpdMin: 0.7,
          vpdMax: 1.0,
          dliRange: '18–22 mol/m²/d',
          fertigationStrategy: 'Frequent moderate pulses; avoid salt buildup.',
        ),
        CropStageRecipe(
          stage: 'Fruiting',
          ecMin: 2.2,
          ecMax: 2.8,
          tdsMin: 1100,
          tdsMax: 1400,
          phMin: 5.7,
          phMax: 6.1,
          tempMin: 19.0,
          tempMax: 22.0,
          humidityMin: 55,
          humidityMax: 68,
          waterLevelMin: 75,
          vpdMin: 0.9,
          vpdMax: 1.3,
          dliRange: '22–28 mol/m²/d',
          fertigationStrategy: 'Keep VPD < 1.35 kPa to prevent Blossom-End Rot.',
        ),
      ],
    ),
    CropProfile(
      id: 'everbearing-strawberry',
      name: 'Day-Neutral Strawberry',
      cultivarExample: 'Albion / Seascape (Gutter / Drip)',
      category: 'Berry & Specialty',
      recommendedSystems: ['DRIP', 'NFT', 'AEROPONICS'],
      description:
          'Low-EC specialty berry crop with high sensitivity to root salinity; requires cool reservoirs and crisp night drops.',
      stages: [
        CropStageRecipe(
          stage: 'Vegetative',
          ecMin: 1.0,
          ecMax: 1.4,
          tdsMin: 500,
          tdsMax: 700,
          phMin: 5.5,
          phMax: 6.0,
          tempMin: 17.0,
          tempMax: 20.0,
          humidityMin: 60,
          humidityMax: 72,
          waterLevelMin: 70,
          vpdMin: 0.6,
          vpdMax: 0.95,
          dliRange: '16–20 mol/m²/d',
          fertigationStrategy: 'Keep crown dry; maintain low salinity (< 1.5 mS/cm).',
        ),
        CropStageRecipe(
          stage: 'Fruiting',
          ecMin: 1.2,
          ecMax: 1.6,
          tdsMin: 600,
          tdsMax: 800,
          phMin: 5.6,
          phMax: 6.1,
          tempMin: 17.0,
          tempMax: 20.0,
          humidityMin: 55,
          humidityMax: 68,
          waterLevelMin: 75,
          vpdMin: 0.8,
          vpdMax: 1.15,
          dliRange: '18–24 mol/m²/d',
          fertigationStrategy: 'Boost potassium slightly during berry swell; avoid high EC.',
        ),
      ],
    ),
  ];
}
