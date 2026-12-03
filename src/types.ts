// รูปแบบข้อมูลที่สร้างโดย tools/build_region.py

export type Ring = [number, number][];
export type PolygonRings = Ring[]; // [outer, ...holes]

export interface Entrance { door: [number, number]; approach: [number, number]; }

export interface BuildingData {
  id: string;
  kind: 'osm' | 'house' | 'civic' | 'shophouse' | 'station' | 'tower' | 'temple' | 'chedi';
  levels: number;
  name: string;
  poly: Ring;
  entrances: Entrance[];
  osm: boolean;
  units?: number;
  unitLevels?: number[];
  front?: [[number, number], [number, number]];
  normal?: [number, number];
  depth?: number;
  palette?: number;
  tag?: string;
  angle?: number; length?: number; width?: number; center?: [number, number];
  interior?: string;
  acc?: 'interior-procedural' | 'exterior-only';
}

export interface ChunkData {
  id: string; i: number; j: number;
  bounds: [number, number, number, number];
  layers: Partial<Record<'major' | 'minor' | 'median' | 'sidewalk' | 'path' | 'park' | 'water' | 'parking' | 'compound', PolygonRings[]>>;
  markings: { kind: 'center' | 'dash'; pts: [number, number][] }[];
  crossings: { a: [number, number]; b: [number, number]; w: number }[];
  buildings: BuildingData[];
  trees: [number, number, number, number][];
  poles: [number, number][];
  wires: [number, number, number, number][];
  pillars: [number, number][];
  viaduct: [number, number][][];
  elevated: { kind: string; pts: [number, number][] }[];
  pavilion?: [number, number];
  nav: { v: number[]; t: number[]; ty: number[] };
}

export interface Destination {
  id: string; name: string; desc: string;
  approach: [number, number]; marker: [number, number];
  kind: string; building: string | null; osm: string | null;
  y?: number; level?: number; interior?: string;
}
export interface FerryEnd { x: number; z: number; name: string; osm: string; dock: [number, number]; }
export interface FerryData { id: string; name: string; osm: string[]; a: FerryEnd; b: FerryEnd; rAB: [number, number][]; rBA: [number, number][]; len: number; fare: number; note: string; }
export interface BusData { id: string; ref: string; name: string; osm: string; pts: [number, number][]; len: number; note: string;
  stops: { id: string; name: string; s: number; x: number; z: number; stopAt: [number, number] }[]; }
export interface SignalData {
  id: number; osm: string[]; x: number; z: number;
  stops: { lane: number; s: number; phase: number; x: number; z: number; h: number }[];
  heads: { x: number; z: number; h: number; phase: number }[];
  peds: { crossing: number; phase: number; a: [number, number]; b: [number, number] }[];
  cycle: { green: number[]; yellow: number; allRed: number; note: string };
}

export interface RegionData {
  id: string; name: string; province: string; version: number;
  origin: { lat: number; lon: number };
  metresPerDeg: { lat: number; lon: number };
  chunkSize: number;
  grid: { x0: number; z0: number; nx: number; nz: number };
  agentRadius: number;
  walkTypes: { id: number; name: string; cost: number; height: number }[];
  chunks: { id: string; i: number; j: number; file: string; tris: number; buildings: number }[];
  destinations: Destination[];
  start: { x: number; z: number; dest: string };
  coarse: { cell: number; nodes: [number, number][]; edges: [number, number][] };
  landmarks: { id: string; kind: string; x: number; z: number; height?: number; building: string }[];
  attribution: { text: string; license: string; url: string; note: string };
  interiors: InteriorSummary[];
  lanes?: LaneData[];
  crossings?: [number, number, number, number, number][];
  signals?: SignalData[];
  transport?: TransportData;
  ferries?: FerryData[];
  buses?: BusData[];
  chedi?: { x: number; z: number; r: number; name: string; osm: string; note: string } | null;
  stats: Record<string, number>;
}

export interface CountryData {
  id: string; name: string;
  outline: [number, number][][];
  outlineSource: string;
  cities: { id: string; name: string; lat: number; lon: number; status: 'detailed' | 'planned'; region?: string; note?: string }[];
  links: [string, string, string][];
}

export interface V2 { x: number; z: number; }

export interface InteriorSummary {
  id: string; building: string; name: string; kind: string; file: string; bbox: [number, number, number, number];
  center: [number, number]; levels: number; accessible: number[]; accuracy: string;
  source: { poi?: string; poi_name?: string; footprint?: string; footprint_note?: string; levels_note?: string; door_note?: string };
}
export interface LaneData { id: number; pts: [number, number][]; next: number[]; speed: number; road: string; kind?: string; }
export interface TransportData {
  parked: { id: string; kind: 'car' | 'moto'; name: string; x: number; z: number; h: number }[];
  stand: { x: number; z: number; name: string; lane: number } | null; note: string;
}

export interface InteriorData {
  id: string; building: string; name: string; kind: string; accuracy: string; accuracyText: string;
  source: InteriorSummary['source']; levels: number; accessible: number[]; ys: number[]; heights: number[];
  footprint: [number, number][]; bbox: [number, number, number, number];
  nav: {
    tiles: { key: string; level: number; v: number[]; t: number[]; ty: number[] }[];
    seams: { a: [number, number]; b: [number, number]; y: number; tiles: [string, string] }[];
    links: { kind: 'elevator'; id: string; a: { x: number; z: number; y: number; level: number }; b: { x: number; z: number; y: number; level: number }; cab: [number, number]; cost: number }[];
  };
  floors: { level: number; y: number; h: number; accessible: boolean; skip?: boolean; wallH?: number | null; slab: PolygonRings[]; ext: PolygonRings[]; int: PolygonRings[];
    glass: [number, number][][]; rooms: { name: string; poly: [number, number][]; c: [number, number] }[]; windows: [[number, number], [number, number]][] }[];
  doors: { level: number; a: [number, number]; b: [number, number]; c: [number, number]; w: number; kind: 'slide' | 'hinge' | 'swing' | 'open' | 'elevator'; ext: boolean; name: string; y: number; h: number }[];
  furniture: { t: string; level: number; x: number; z: number; y: number; h: number; corners: [number, number][]; solid: boolean; act?: string; use?: [number, number];
    face?: number; label?: string; items?: string; seat?: [number, number]; v?: number; table?: number }[];
  stairs: { from_: number; a: [number, number]; b: [number, number]; w: number; y0: number; y1: number; kind?: 'stairs' | 'escalator' }[];
  station?: { u: [number, number]; v: [number, number]; c: [number, number]; umin: number; umax: number; vmin: number; vmax: number; pw: number; side?: number; gateU?: number; tracks?: [number, number][][]; trackY?: number; note?: string };
  bridges?: { pts: [number, number][]; w: number; level: number; y: number }[];
  elevator: { shaft: [number, number][]; cab: [number, number]; door: [number, number]; lobby: [number, number]; face: number; floors: number[]; ys: number[]; w: number } | null;
  npcs: { role: string; name: string; level: number; x: number; z: number; y: number; face: number; lines: string[]; hours: [number, number] }[];
}
