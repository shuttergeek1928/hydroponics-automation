import type { CropProfile, SystemType } from './types';

export interface VpdResult {
  vpdKpa: number;
  airVpdKpa: number;
  svpKpa: number;
  status: 'optimal' | 'warning' | 'danger';
  zoneLabel: string;
  recommendation: string;
}

/**
 * Computes saturation vapor pressure (Magnus-Tetens equation) and Leaf-to-Air VPD in kPa.
 * Defaults to a -1.5°C leaf-temperature offset for actively transpiring polyhouse canopies.
 */
export function calculateVpd(
  ambientTempC: number,
  humidityPct: number,
  leafTempOffsetC = -1.5
): VpdResult {
  const safeRh = Math.max(1, Math.min(100, humidityPct));
  const svpAir = 0.61078 * Math.exp((17.27 * ambientTempC) / (ambientTempC + 237.3));
  const leafTempC = ambientTempC + leafTempOffsetC;
  const svpLeaf = 0.61078 * Math.exp((17.27 * leafTempC) / (leafTempC + 237.3));
  const avpAir = svpAir * (safeRh / 100);

  const airVpdKpa = Math.max(0, Number((svpAir - avpAir).toFixed(2)));
  const vpdKpa = Math.max(0, Number((svpLeaf - avpAir).toFixed(2)));
  const svpKpa = Number(svpAir.toFixed(2));

  if (vpdKpa < 0.4) {
    return {
      vpdKpa,
      airVpdKpa,
      svpKpa,
      status: 'danger',
      zoneLabel: 'Condensation & Fungal Risk',
      recommendation:
        'VPD too low (<0.4 kPa): Engage HAF circulation fans, crack roof vents, or pulse exhaust fans to prevent Botrytis and calcium deficiency.',
    };
  }
  if (vpdKpa < 0.8) {
    return {
      vpdKpa,
      airVpdKpa,
      svpKpa,
      status: 'optimal',
      zoneLabel: 'Propagation & Early Vegetative',
      recommendation:
        'Gentle transpiration zone (0.4–0.8 kPa): Ideal for seedlings, clones, and young NFT leafy greens.',
    };
  }
  if (vpdKpa <= 1.2) {
    return {
      vpdKpa,
      airVpdKpa,
      svpKpa,
      status: 'optimal',
      zoneLabel: 'Peak Vegetative Growth',
      recommendation:
        'Optimal stomatal conductance (0.8–1.2 kPa): Maximizes CO2 uptake and xylem calcium transport.',
    };
  }
  if (vpdKpa <= 1.6) {
    return {
      vpdKpa,
      airVpdKpa,
      svpKpa,
      status: 'warning',
      zoneLabel: 'Generative / High Transpiration',
      recommendation:
        'Strong generative pull (1.2–1.6 kPa): Suitable for flowering/fruiting tomatoes & peppers; increase Dutch Bucket fertigation pulse frequency.',
    };
  }
  return {
    vpdKpa,
    airVpdKpa,
    svpKpa,
    status: 'danger',
    zoneLabel: 'Stomatal Closure & BER Stress',
    recommendation:
      'VPD critical (>1.6 kPa): Deploy shade net, activate pad-and-fan cooling or high-pressure fogger to avoid tipburn and Blossom-End Rot.',
  };
}

/**
 * Converts TDS (ppm) to Electrical Conductivity (mS/cm at 25°C).
 * Matches DFRobot Gravity TDS firmware default 0.5 NaCl factor (500 ppm = 1.0 mS/cm).
 */
export function tdsToEc(tdsPpm: number, scale = 500): number {
  if (!Number.isFinite(tdsPpm) || tdsPpm <= 0 || scale <= 0) return 0;
  return Number((tdsPpm / scale).toFixed(2));
}

export function ecToTds(ecMs: number, scale = 500): number {
  if (!Number.isFinite(ecMs) || ecMs <= 0 || scale <= 0) return 0;
  return Math.round(ecMs * scale);
}

export interface DoSaturationResult {
  saturationMgL: number;
  saturationPct: number;
  pythiumRisk: 'low' | 'elevated' | 'high';
  note: string;
}

/**
 * Estimates freshwater dissolved oxygen saturation vs water temperature and evaluates Pythium root-rot risk.
 */
export function calculateDoSaturation(waterTempC: number, doMgL: number): DoSaturationResult {
  const t = Math.max(0, Math.min(40, waterTempC));
  const saturationMgL = Number((14.62 - 0.3898 * t + 0.006969 * t * t - 0.00005897 * t * t * t).toFixed(2));
  const saturationPct = saturationMgL > 0 ? Math.round((doMgL / saturationMgL) * 100) : 0;

  if (t > 24 || doMgL < 4.5) {
    return {
      saturationMgL,
      saturationPct,
      pythiumRisk: 'high',
      note: 'High Pythium root-rot risk: Cool reservoir below 22°C and maximize aeration.',
    };
  }
  if (t > 22 || doMgL < 6.0) {
    return {
      saturationMgL,
      saturationPct,
      pythiumRisk: 'elevated',
      note: 'Watch root oxygenation: Maintain DO > 6.0 mg/L as reservoir warms.',
    };
  }
  return {
    saturationMgL,
    saturationPct,
    pythiumRisk: 'low',
    note: 'Aerobic root zone nominal; low pathogen pressure.',
  };
}

export const SYSTEM_TYPE_LABELS: Record<SystemType, string> = {
  NFT: 'NFT (Nutrient Film Technique)',
  DWC: 'DWC / RDWC (Deep Water Culture)',
  DUTCH_BUCKET: 'Dutch Buckets (Bato Substrate)',
  DRIP: 'Drip Fertigation (Coco / Perlite)',
  AEROPONICS: 'High-Pressure Aeroponics',
  POLYHOUSE: 'Polyhouse Climate & Multi-Zone',
};

export const CROP_PROFILES: CropProfile[] = [
  {
    id: 'tomato-indeterminate',
    name: 'Indeterminate Vine Tomato',
    cultivarExample: 'Beefsteak / Cherry Vine (Polyhouse)',
    recommendedSystems: ['DUTCH_BUCKET', 'POLYHOUSE', 'DRIP'],
    category: 'Vine Fruiting',
    description:
      'High-wire polyhouse vine crop grown in perlite/coco Dutch Buckets with generative EC steering and P1/P2/P3 leachate management.',
    stages: [
      {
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
        dayAirTempC: '22–25°C',
        nightAirTempC: '18–20°C',
        fertigationStrategy: 'Light vegetative pulses maintaining uniform 60–65% substrate VWC; avoid over-saturation.',
        polyhouseClimateNotes: 'Keep vents modulated to avoid cold drafts; maintain gentle HAF airflow (0.3 m/s).',
      },
      {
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
        dayAirTempC: '23–27°C',
        nightAirTempC: '18–20°C',
        fertigationStrategy: '4–6 daytime pulses (3–5% VWC shot size); target 15% daily leachate drain with ΔEC < +0.5 mS/cm.',
        polyhouseClimateNotes: 'Deploy 35% Aluminet shade net above 950 µmol/m²/s midday solar radiation.',
      },
      {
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
        dayAirTempC: '24–28°C',
        nightAirTempC: '17–19°C',
        fertigationStrategy: 'Generative steering: P1 ramp 2h after sunrise, P2 steady 20% drain, P3 stop 2h pre-sunset for 15–20% overnight dry-back.',
        polyhouseClimateNotes: 'VPD 1.0–1.3 kPa promotes pollen shed and Ca²⁺ flow; avoid RH > 80% overnight.',
      },
      {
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
        dayAirTempC: '24–28°C',
        nightAirTempC: '16–18°C',
        fertigationStrategy: '8–12 pulses/day targeting 20–25% runoff; boost K:N ratio for fruit Brix and monitor drain EC < 4.4 mS/cm.',
        polyhouseClimateNotes: 'Prevent Blossom-End Rot: trigger evaporative pad-fan / fogger whenever VPD > 1.55 kPa.',
      },
    ],
  },
  {
    id: 'bell-pepper-capsicum',
    name: 'Polyhouse Bell Pepper (Capsicum)',
    cultivarExample: 'Red / Yellow Sweet Capsicum',
    recommendedSystems: ['DUTCH_BUCKET', 'POLYHOUSE', 'DRIP'],
    category: 'Vine Fruiting',
    description:
      'Calcium-sensitive polyhouse Dutch Bucket crop demanding tight root-zone moisture stability and balanced VPD to prevent fruit cracking and BER.',
    stages: [
      {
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
        dliRange: '18–24 mol/m²/d',
        dayAirTempC: '23–27°C',
        nightAirTempC: '18–20°C',
        fertigationStrategy: 'Consistent daytime pulses keeping 15% drain; avoid severe dry-back during canopy frame building.',
        polyhouseClimateNotes: 'Maintain HAF circulation fans and positive daytime DIF (+5°C) for strong stem caliper.',
      },
      {
        stage: 'Flowering',
        ecMin: 2.2,
        ecMax: 2.6,
        tdsMin: 1100,
        tdsMax: 1300,
        phMin: 5.6,
        phMax: 6.0,
        tempMin: 19.0,
        tempMax: 22.0,
        humidityMin: 58,
        humidityMax: 70,
        waterLevelMin: 70,
        vpdMin: 0.9,
        vpdMax: 1.25,
        dliRange: '22–28 mol/m²/d',
        dayAirTempC: '23–26°C',
        nightAirTempC: '17–19°C',
        fertigationStrategy: 'Moderate dry-back (12–15%) to encourage flower set without aborting buds.',
        polyhouseClimateNotes: 'Cap daytime air temperature < 29°C to prevent pollen sterility and flower drop.',
      },
      {
        stage: 'Fruiting',
        ecMin: 2.5,
        ecMax: 3.0,
        tdsMin: 1250,
        tdsMax: 1500,
        phMin: 5.7,
        phMax: 6.1,
        tempMin: 19.0,
        tempMax: 22.0,
        humidityMin: 55,
        humidityMax: 68,
        waterLevelMin: 75,
        vpdMin: 1.0,
        vpdMax: 1.35,
        dliRange: '24–30 mol/m²/d',
        dayAirTempC: '24–27°C',
        nightAirTempC: '18–20°C',
        fertigationStrategy: '10+ daytime pulses (20% drain) with elevated Calcium Nitrate (Tank A) separated from sulfates (Tank B).',
        polyhouseClimateNotes: 'Keep VPD < 1.4 kPa and shade intense afternoon sun to eliminate sunscald & Blossom-End Rot.',
      },
    ],
  },
  {
    id: 'cucumber-english',
    name: 'Polyhouse English Cucumber',
    cultivarExample: 'Parthenocarpic Seedless Cucumber',
    recommendedSystems: ['DUTCH_BUCKET', 'POLYHOUSE', 'DRIP'],
    category: 'Vine Fruiting',
    description:
      'Fast-transpiring, salt-sensitive polyhouse vine crop requiring high-frequency low-EC irrigation and warm humid nights.',
    stages: [
      {
        stage: 'Vegetative',
        ecMin: 1.6,
        ecMax: 2.0,
        tdsMin: 800,
        tdsMax: 1000,
        phMin: 5.5,
        phMax: 5.9,
        tempMin: 20.0,
        tempMax: 22.5,
        humidityMin: 65,
        humidityMax: 78,
        waterLevelMin: 70,
        vpdMin: 0.7,
        vpdMax: 1.0,
        dliRange: '18–24 mol/m²/d',
        dayAirTempC: '24–28°C',
        nightAirTempC: '19–21°C',
        fertigationStrategy: 'Frequent low-EC shots targeting 15–20% leachate; never allow substrate salt buildup.',
        polyhouseClimateNotes: 'Sensitive to cold shock; close side curtains below 19°C and maintain gentle misting if VPD > 1.2 kPa.',
      },
      {
        stage: 'Fruiting',
        ecMin: 2.2,
        ecMax: 2.7,
        tdsMin: 1100,
        tdsMax: 1350,
        phMin: 5.6,
        phMax: 6.0,
        tempMin: 20.0,
        tempMax: 22.5,
        humidityMin: 60,
        humidityMax: 75,
        waterLevelMin: 75,
        vpdMin: 0.9,
        vpdMax: 1.3,
        dliRange: '25–32 mol/m²/d',
        dayAirTempC: '25–29°C',
        nightAirTempC: '18–20°C',
        fertigationStrategy: '10–15 daytime pulses/day with 25% drain fraction to supply peak fruit expansion water demand.',
        polyhouseClimateNotes: 'Run CO2 enrichment at 800–1000 ppm when roof vents are closed during morning sun.',
      },
    ],
  },
  {
    id: 'lettuce-nft-dwc',
    name: 'Butterhead & Romaine Lettuce',
    cultivarExample: 'Rex Butterhead / Salanova (NFT & DWC)',
    recommendedSystems: ['NFT', 'DWC', 'POLYHOUSE'],
    category: 'Leafy Greens',
    description:
      'Rapid-turn leafy crop optimized for continuous 1.5–2.0 L/min NFT gullies or oxygenated DWC rafts with strict tipburn & Pythium control.',
    stages: [
      {
        stage: 'Seedling',
        ecMin: 0.8,
        ecMax: 1.0,
        tdsMin: 400,
        tdsMax: 500,
        phMin: 5.6,
        phMax: 6.0,
        tempMin: 19.0,
        tempMax: 21.0,
        humidityMin: 65,
        humidityMax: 80,
        waterLevelMin: 65,
        vpdMin: 0.5,
        vpdMax: 0.75,
        dliRange: '10–12 mol/m²/d',
        dayAirTempC: '20–22°C',
        nightAirTempC: '17–19°C',
        fertigationStrategy: 'Continuous thin-film recirculation (~1.0 L/min) or ebb-flood bench cycles; high DO > 7 mg/L.',
        polyhouseClimateNotes: 'Gentle humidity keeps cotyledons turgid without stretching hypocotyls.',
      },
      {
        stage: 'Vegetative',
        ecMin: 1.2,
        ecMax: 1.6,
        tdsMin: 600,
        tdsMax: 800,
        phMin: 5.6,
        phMax: 6.2,
        tempMin: 18.0,
        tempMax: 21.0,
        humidityMin: 55,
        humidityMax: 70,
        waterLevelMin: 75,
        vpdMin: 0.8,
        vpdMax: 1.1,
        dliRange: '14–17 mol/m²/d',
        dayAirTempC: '20–24°C',
        nightAirTempC: '16–18°C',
        fertigationStrategy: 'Continuous 1.5–2.0 L/min NFT gully flow; engage chiller above 21.5°C to eliminate Pythium root rot.',
        polyhouseClimateNotes: 'Vertical HAF airflow across head hearts + VPD 0.8–1.1 kPa prevents inner-leaf tipburn.',
      },
      {
        stage: 'Harvest',
        ecMin: 1.0,
        ecMax: 1.4,
        tdsMin: 500,
        tdsMax: 700,
        phMin: 5.8,
        phMax: 6.2,
        tempMin: 18.0,
        tempMax: 20.0,
        humidityMin: 55,
        humidityMax: 68,
        waterLevelMin: 75,
        vpdMin: 0.8,
        vpdMax: 1.1,
        dliRange: '14–16 mol/m²/d',
        dayAirTempC: '18–22°C',
        nightAirTempC: '15–17°C',
        fertigationStrategy: '48-hour pre-harvest EC taper down to 1.0–1.1 mS/cm improves crispness and lowers tissue nitrates.',
        polyhouseClimateNotes: 'Harvest early morning while leaf turgor and pre-sunrise sugar reserves peak.',
      },
    ],
  },
  {
    id: 'sweet-basil',
    name: 'Genovese Sweet Basil',
    cultivarExample: 'Aroma 2 / Genovese (NFT & DWC)',
    recommendedSystems: ['NFT', 'DWC'],
    category: 'Culinary Herbs',
    description:
      'Warm-loving aromatic culinary herb thriving at higher root/air temperatures and moderate-to-high EC for dense essential oil synthesis.',
    stages: [
      {
        stage: 'Seedling',
        ecMin: 0.8,
        ecMax: 1.1,
        tdsMin: 400,
        tdsMax: 550,
        phMin: 5.6,
        phMax: 6.0,
        tempMin: 20.0,
        tempMax: 22.0,
        humidityMin: 60,
        humidityMax: 75,
        waterLevelMin: 70,
        vpdMin: 0.55,
        vpdMax: 0.85,
        dliRange: '12–15 mol/m²/d',
        dayAirTempC: '22–25°C',
        nightAirTempC: '19–21°C',
        fertigationStrategy: 'Continuous NFT or heavily aerated DWC; prevent chilling injury (<17°C turns leaves black).',
        polyhouseClimateNotes: 'Keep night air temperature above 18°C to prevent downy mildew condensation.',
      },
      {
        stage: 'Vegetative',
        ecMin: 1.4,
        ecMax: 2.0,
        tdsMin: 700,
        tdsMax: 1000,
        phMin: 5.6,
        phMax: 6.2,
        tempMin: 20.0,
        tempMax: 23.0,
        humidityMin: 50,
        humidityMax: 68,
        waterLevelMin: 75,
        vpdMin: 0.8,
        vpdMax: 1.2,
        dliRange: '16–22 mol/m²/d',
        dayAirTempC: '24–28°C',
        nightAirTempC: '18–21°C',
        fertigationStrategy: 'Continuous flow; top above second true node to double lateral branching prior to harvest cuts.',
        polyhouseClimateNotes: 'Strong airflow and RH < 68% prevents Peronospora belbahrii (basil downy mildew).',
      },
    ],
  },
  {
    id: 'strawberry-albion',
    name: 'Polyhouse Albion Strawberry',
    cultivarExample: 'Day-Neutral Albion / San Andreas',
    recommendedSystems: ['DRIP', 'NFT', 'POLYHOUSE'],
    category: 'Berry & Specialty',
    description:
      'Cool-root, elevated-gutter polyhouse berry crop sensitive to root salinity, requiring cool night DIF for high fruit Brix.',
    stages: [
      {
        stage: 'Vegetative',
        ecMin: 1.0,
        ecMax: 1.2,
        tdsMin: 500,
        tdsMax: 600,
        phMin: 5.5,
        phMax: 5.8,
        tempMin: 18.0,
        tempMax: 20.0,
        humidityMin: 60,
        humidityMax: 72,
        waterLevelMin: 70,
        vpdMin: 0.7,
        vpdMax: 1.0,
        dliRange: '16–20 mol/m²/d',
        dayAirTempC: '20–24°C',
        nightAirTempC: '12–15°C',
        fertigationStrategy: 'Salt-sensitive: keep drain EC < 1.6 mS/cm with clean coco coir gutter drip pulses.',
        polyhouseClimateNotes: 'Night cooling + morning dry air prevents crown rot and powdery mildew.',
      },
      {
        stage: 'Fruiting',
        ecMin: 1.3,
        ecMax: 1.8,
        tdsMin: 650,
        tdsMax: 900,
        phMin: 5.5,
        phMax: 6.0,
        tempMin: 18.0,
        tempMax: 20.0,
        humidityMin: 55,
        humidityMax: 68,
        waterLevelMin: 75,
        vpdMin: 0.85,
        vpdMax: 1.2,
        dliRange: '20–25 mol/m²/d',
        dayAirTempC: '20–24°C',
        nightAirTempC: '10–13°C',
        fertigationStrategy: 'Pulse fertigation with elevated Potassium & Boron; target 15–20% runoff to flush chlorides.',
        polyhouseClimateNotes: 'Wide day/night temperature differential (10–12°C DIF) concentrates fruit sweetness (Brix > 9).',
      },
    ],
  },
  {
    id: 'aeroponics-hpa',
    name: 'High-Pressure Aeroponic Greens',
    cultivarExample: 'Kale / Micro-Herbs / Seed Tubers (HPA 80 PSI)',
    recommendedSystems: ['AEROPONICS'],
    category: 'Leafy Greens',
    description:
      'Suspended-root mist chamber achieving near-100% oxygen availability via 50 µm droplet duty cycling.',
    stages: [
      {
        stage: 'Seedling',
        ecMin: 0.9,
        ecMax: 1.2,
        tdsMin: 450,
        tdsMax: 600,
        phMin: 5.6,
        phMax: 6.0,
        tempMin: 18.5,
        tempMax: 20.5,
        humidityMin: 65,
        humidityMax: 80,
        waterLevelMin: 70,
        vpdMin: 0.55,
        vpdMax: 0.85,
        dliRange: '12–15 mol/m²/d',
        dayAirTempC: '20–23°C',
        nightAirTempC: '17–19°C',
        fertigationStrategy: 'Short high-frequency HPA mist: 4s ON / 180s OFF daytime, 4s ON / 360s OFF night.',
        polyhouseClimateNotes: 'Insulate root chamber against radiant solar heat gain so mist stays < 21°C.',
      },
      {
        stage: 'Vegetative',
        ecMin: 1.5,
        ecMax: 2.0,
        tdsMin: 750,
        tdsMax: 1000,
        phMin: 5.6,
        phMax: 6.1,
        tempMin: 18.0,
        tempMax: 20.5,
        humidityMin: 55,
        humidityMax: 70,
        waterLevelMin: 75,
        vpdMin: 0.85,
        vpdMax: 1.15,
        dliRange: '15–20 mol/m²/d',
        dayAirTempC: '21–25°C',
        nightAirTempC: '16–19°C',
        fertigationStrategy: '5s ON / 240s OFF duty cycle at 80–100 PSI; monitor accumulator pressure & root-zone fail-safe timer.',
        polyhouseClimateNotes: 'Zero stagnant water film allows rapid dense white root hair proliferation.',
      },
    ],
  },
];
