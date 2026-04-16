export type BodyId =
  | "sun"
  | "mercury"
  | "venus"
  | "earth"
  | "moon"
  | "mars"
  | "jupiter"
  | "io"
  | "europa"
  | "ganymede"
  | "callisto"
  | "saturn"
  | "titan"
  | "uranus"
  | "neptune"
  | "triton";

export interface CelestialBodyConstant {
  id: BodyId;
  displayName: string;
  mu: number;
  radius: number;
  j2?: number;
  parentId?: BodyId;
}

export const ASTRONOMICAL_UNIT_METERS = 149_597_870_700;

export const CELESTIAL_BODIES: Record<BodyId, CelestialBodyConstant> = {
  sun: {
    id: "sun",
    displayName: "Sun",
    mu: 1.32712440018e20,
    radius: 695_700_000
  },
  mercury: {
    id: "mercury",
    displayName: "Mercury",
    mu: 2.2032e13,
    radius: 2_439_700,
    parentId: "sun"
  },
  venus: {
    id: "venus",
    displayName: "Venus",
    mu: 3.24859e14,
    radius: 6_051_800,
    parentId: "sun"
  },
  earth: {
    id: "earth",
    displayName: "Earth",
    mu: 3.986004418e14,
    radius: 6_378_137,
    j2: 1.08262668e-3,
    parentId: "sun"
  },
  moon: {
    id: "moon",
    displayName: "Moon",
    mu: 4.9048695e12,
    radius: 1_737_400,
    parentId: "earth"
  },
  mars: {
    id: "mars",
    displayName: "Mars",
    mu: 4.282837e13,
    radius: 3_389_500,
    j2: 1.96045e-3,
    parentId: "sun"
  },
  jupiter: {
    id: "jupiter",
    displayName: "Jupiter",
    mu: 1.26686534e17,
    radius: 69_911_000,
    j2: 0.0146966,
    parentId: "sun"
  },
  io: {
    id: "io",
    displayName: "Io",
    mu: 5.959916e12,
    radius: 1_821_490,
    parentId: "jupiter"
  },
  europa: {
    id: "europa",
    displayName: "Europa",
    mu: 3.202739e12,
    radius: 1_560_800,
    parentId: "jupiter"
  },
  ganymede: {
    id: "ganymede",
    displayName: "Ganymede",
    mu: 9.887834e12,
    radius: 2_634_100,
    parentId: "jupiter"
  },
  callisto: {
    id: "callisto",
    displayName: "Callisto",
    mu: 7.179289e12,
    radius: 2_410_300,
    parentId: "jupiter"
  },
  saturn: {
    id: "saturn",
    displayName: "Saturn",
    mu: 3.7931187e16,
    radius: 58_232_000,
    j2: 0.01629071,
    parentId: "sun"
  },
  titan: {
    id: "titan",
    displayName: "Titan",
    mu: 8.978e12,
    radius: 2_575_500,
    parentId: "saturn"
  },
  uranus: {
    id: "uranus",
    displayName: "Uranus",
    mu: 5.793939e15,
    radius: 25_362_000,
    j2: 0.00334343,
    parentId: "sun"
  },
  neptune: {
    id: "neptune",
    displayName: "Neptune",
    mu: 6.836529e15,
    radius: 24_622_000,
    j2: 0.003411,
    parentId: "sun"
  },
  triton: {
    id: "triton",
    displayName: "Triton",
    mu: 1.4276e12,
    radius: 1_353_400,
    parentId: "neptune"
  }
};

export const DEFAULT_SIMULATION_BODIES: BodyId[] = [
  "sun",
  "mercury",
  "venus",
  "earth",
  "moon",
  "mars",
  "jupiter",
  "io",
  "europa",
  "ganymede",
  "callisto",
  "saturn",
  "titan",
  "uranus",
  "neptune",
  "triton"
];