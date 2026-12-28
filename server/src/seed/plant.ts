import type { AssetInput, Criticality, FailureCause, PartInput } from "@torsi/shared";

/**
 * An invented seafood processing plant with a cold store, a common kind of
 * factory around Makassar. No real company, product or person is described.
 */

export const areaNames = ["Engine room", "Receiving", "Processing hall", "Cold store", "Utilities", "Loading dock"] as const;
type AreaName = (typeof areaNames)[number];

export const partList: (PartInput & { stock: number })[] = [
  { sku: "OIL-R68", name: "Refrigeration oil R68", unit: "L", minStock: 40, unitCost: 68_000, bin: "A1-01", stock: 120 },
  { sku: "OIL-H46", name: "Hydraulic oil H46", unit: "L", minStock: 20, unitCost: 42_000, bin: "A1-02", stock: 60 },
  { sku: "OIL-15W40", name: "Engine oil 15W-40", unit: "L", minStock: 16, unitCost: 55_000, bin: "A1-03", stock: 48 },
  { sku: "GRS-FG2", name: "Food-grade grease", unit: "tube", minStock: 6, unitCost: 185_000, bin: "A1-05", stock: 18 },
  { sku: "FLT-OIL-C", name: "Oil filter, screw compressor", unit: "pcs", minStock: 3, unitCost: 1_250_000, bin: "A2-01", stock: 8 },
  { sku: "FLT-SUC", name: "Suction strainer", unit: "pcs", minStock: 2, unitCost: 940_000, bin: "A2-02", stock: 5 },
  { sku: "FLT-AIR", name: "Air filter element", unit: "pcs", minStock: 4, unitCost: 310_000, bin: "A2-03", stock: 10 },
  { sku: "FLT-GEN", name: "Generator filter set", unit: "set", minStock: 2, unitCost: 780_000, bin: "A2-04", stock: 4 },
  { sku: "SEAL-CMP", name: "Shaft seal, screw compressor", unit: "pcs", minStock: 1, unitCost: 8_600_000, bin: "B1-01", stock: 3 },
  { sku: "SEAL-PMP", name: "Mechanical seal, 40 mm", unit: "pcs", minStock: 2, unitCost: 1_450_000, bin: "B1-02", stock: 5 },
  { sku: "BRG-6205", name: "Bearing 6205-2RS", unit: "pcs", minStock: 6, unitCost: 95_000, bin: "B2-01", stock: 20 },
  { sku: "BRG-6308", name: "Bearing 6308-2RS", unit: "pcs", minStock: 4, unitCost: 240_000, bin: "B2-02", stock: 12 },
  { sku: "BLT-B52", name: "V-belt B52", unit: "pcs", minStock: 6, unitCost: 88_000, bin: "B3-01", stock: 16 },
  { sku: "BLT-CNV", name: "Modular conveyor belt", unit: "m", minStock: 4, unitCost: 1_100_000, bin: "B3-02", stock: 9 },
  { sku: "SPR-CNV", name: "Conveyor drive sprocket", unit: "pcs", minStock: 2, unitCost: 520_000, bin: "B3-03", stock: 6 },
  { sku: "CTR-25A", name: "Contactor 25 A", unit: "pcs", minStock: 3, unitCost: 365_000, bin: "C1-01", stock: 9 },
  { sku: "SNS-PT100", name: "Temperature sensor PT100", unit: "pcs", minStock: 3, unitCost: 290_000, bin: "C1-02", stock: 9 },
  { sku: "SNS-PRX", name: "Proximity sensor M18", unit: "pcs", minStock: 3, unitCost: 410_000, bin: "C1-03", stock: 8 },
  { sku: "HTR-DEF", name: "Defrost heater 1.2 kW", unit: "pcs", minStock: 2, unitCost: 675_000, bin: "C2-01", stock: 6 },
  { sku: "HTR-VAC", name: "Vacuum sealing bar", unit: "pcs", minStock: 2, unitCost: 830_000, bin: "C2-02", stock: 5 },
  { sku: "BLD-ICE", name: "Ice scraper blade", unit: "pcs", minStock: 2, unitCost: 2_150_000, bin: "C3-01", stock: 5 },
  { sku: "BAT-12V", name: "Battery 12 V 100 Ah", unit: "pcs", minStock: 1, unitCost: 1_650_000, bin: "D1-01", stock: 3 },
];

export interface Fault {
  title: string;
  description: string;
  cause: FailureCause;
  fix: string;
  /** Typical hours from stop to running again. Null when the machine keeps running. */
  hours: number | null;
  parts?: [sku: string, quantity: number][];
}

export interface Service {
  title: string;
  days?: number;
  hours?: number;
  lead?: number;
  minutes: number;
  tasks: string[];
  parts?: [sku: string, quantity: number][];
}

interface Kind {
  category: string;
  /** Who usually works on it: indexes into the list of technicians. */
  crew: number[];
  services: Service[];
  faults: Fault[];
}

const kinds = {
  screwCompressor: {
    category: "Refrigeration compressor",
    crew: [0, 1],
    services: [
      {
        title: "Oil and filter change",
        hours: 2000,
        lead: 7,
        minutes: 180,
        tasks: [
          "Isolate, lock out and tag the compressor",
          "Record oil level and discharge temperature",
          "Drain the oil and check it for metal particles",
          "Replace the oil filter and refill",
          "Check the shaft seal for leaks",
          "Run for 15 minutes and record the pressures",
        ],
        parts: [
          ["OIL-R68", 18],
          ["FLT-OIL-C", 1],
        ],
      },
      {
        title: "Vibration and alignment check",
        days: 90,
        lead: 10,
        minutes: 90,
        tasks: ["Measure vibration on both bearings", "Check coupling alignment", "Tighten the foundation bolts", "Test the high-pressure cut-out"],
      },
    ],
    faults: [
      {
        title: "Tripped on high discharge temperature",
        description: "Compressor stopped by itself. The panel shows a high discharge temperature alarm.",
        cause: "contamination",
        fix: "Cleaned the oil cooler and replaced the oil filter. Temperature is back to normal.",
        hours: 5,
        parts: [["FLT-OIL-C", 1]],
      },
      {
        title: "Shaft seal is leaking oil",
        description: "Oil under the coupling guard, about a cup per shift.",
        cause: "wear",
        fix: "Replaced the shaft seal and checked alignment.",
        hours: 15,
        parts: [
          ["SEAL-CMP", 1],
          ["OIL-R68", 6],
        ],
      },
      {
        title: "Suction pressure is low",
        description: "Suction pressure reads lower than usual with the same load.",
        cause: "contamination",
        fix: "Cleaned the suction line and replaced the strainer.",
        hours: null,
        parts: [["FLT-SUC", 1]],
      },
    ],
  },
  condenser: {
    category: "Condenser",
    crew: [0, 1],
    services: [
      {
        title: "Clean nozzles and basin",
        days: 30,
        minutes: 120,
        tasks: [
          "Stop the fan and lock out",
          "Clean the spray nozzles",
          "Flush the basin and remove scale",
          "Check water treatment dosing",
          "Check belt tension",
        ],
      },
      {
        title: "Fan and motor service",
        days: 180,
        lead: 14,
        minutes: 150,
        tasks: ["Grease the fan bearings", "Replace the V-belts", "Check blades for corrosion", "Measure motor current"],
        parts: [
          ["BLT-B52", 2],
          ["GRS-FG2", 1],
        ],
      },
    ],
    faults: [
      {
        title: "Fan belt snapped",
        description: "Loud bang, the fan has stopped and head pressure is climbing.",
        cause: "wear",
        fix: "Fitted new belts and set the tension.",
        hours: 2.5,
        parts: [["BLT-B52", 2]],
      },
      {
        title: "Water pump is noisy",
        description: "Grinding noise from the spray pump at start-up.",
        cause: "wear",
        fix: "Replaced the pump bearings.",
        hours: 6,
        parts: [["BRG-6205", 2]],
      },
    ],
  },
  iceMachine: {
    category: "Ice machine",
    crew: [1, 2],
    services: [
      {
        title: "Descale and check scraper",
        hours: 700,
        lead: 5,
        minutes: 120,
        tasks: [
          "Empty the drum and lock out",
          "Circulate descaler for 30 minutes",
          "Rinse until the water is clear",
          "Check blade clearance",
          "Grease the scraper gearbox",
        ],
        parts: [["GRS-FG2", 1]],
      },
    ],
    faults: [
      {
        title: "Ice comes out wet",
        description: "Flakes are thin and wet. Receiving is running short of ice.",
        cause: "wear",
        fix: "Replaced the scraper blade and reset the clearance.",
        hours: 7,
        parts: [["BLD-ICE", 1]],
      },
      {
        title: "Drum motor overload",
        description: "The overload relay trips a few minutes after restart.",
        cause: "electrical",
        fix: "Replaced a burnt contactor and tightened the terminals.",
        hours: 3,
        parts: [["CTR-25A", 1]],
      },
    ],
  },
  freezer: {
    category: "Freezer",
    crew: [0, 2],
    services: [
      {
        title: "Defrost system and fan check",
        days: 30,
        minutes: 90,
        tasks: [
          "Test each defrost heater",
          "Check fan guards and blades",
          "Check door gaskets and heaters",
          "Compare the temperature sensors with a reference",
        ],
      },
      {
        title: "Fan bearing service",
        days: 120,
        lead: 10,
        minutes: 180,
        tasks: ["Lock out the fans", "Grease or replace the bearings", "Check for ice on the coil", "Record fan currents"],
        parts: [["GRS-FG2", 1]],
      },
    ],
    faults: [
      {
        title: "Temperature will not go below -20 °C",
        description: "Freezing takes three hours longer than normal. Ice is building up on the coil.",
        cause: "electrical",
        fix: "Replaced two failed defrost heaters and cleared the coil.",
        hours: 6,
        parts: [["HTR-DEF", 2]],
      },
      {
        title: "Fan 2 has stopped",
        description: "One fan is not turning. There is a burnt smell near the motor.",
        cause: "wear",
        fix: "Replaced the fan bearings and tested the motor winding.",
        hours: 5,
        parts: [["BRG-6308", 2]],
      },
      {
        title: "Temperature reading jumps",
        description: "The display jumps between -18 and -40 °C.",
        cause: "electrical",
        fix: "Replaced the sensor and its connector.",
        hours: null,
        parts: [["SNS-PT100", 1]],
      },
    ],
  },
  conveyor: {
    category: "Conveyor",
    crew: [2, 3],
    services: [
      {
        title: "Belt, sprocket and bearing check",
        days: 30,
        minutes: 60,
        tasks: [
          "Lock out the drive",
          "Check belt links for cracks",
          "Check sprocket wear",
          "Grease the bearings with food-grade grease",
          "Test both emergency stops",
        ],
        parts: [["GRS-FG2", 1]],
      },
    ],
    faults: [
      {
        title: "Belt jumps on the drive sprocket",
        description: "The belt slips when it is loaded. Trays are piling up at the infeed.",
        cause: "wear",
        fix: "Replaced the worn sprockets and two metres of belt.",
        hours: 4,
        parts: [
          ["SPR-CNV", 2],
          ["BLT-CNV", 2],
        ],
      },
      {
        title: "Stops at random",
        description: "The line stops and starts again after a reset.",
        cause: "electrical",
        fix: "Replaced a water-damaged proximity sensor and sealed the junction box.",
        hours: 2.5,
        parts: [["SNS-PRX", 1]],
      },
      {
        title: "Belt runs to one side",
        description: "The belt rubs on the left guide.",
        cause: "misalignment",
        fix: "Aligned the idler shaft and adjusted the tension.",
        hours: 1.5,
      },
    ],
  },
  packer: {
    category: "Packing",
    crew: [2, 3],
    services: [
      {
        title: "Seal bar and vacuum pump service",
        days: 45,
        minutes: 90,
        tasks: ["Clean the seal bars and check the tape", "Change the vacuum pump oil", "Check the lid gasket", "Test a pack for leaks"],
        parts: [["OIL-H46", 2]],
      },
    ],
    faults: [
      {
        title: "Packs lose vacuum",
        description: "One pack in ten is loose after a few minutes.",
        cause: "wear",
        fix: "Replaced the sealing bar and lid gasket.",
        hours: 3,
        parts: [["HTR-VAC", 1]],
      },
      {
        title: "Pump will not reach full vacuum",
        description: "The cycle takes twice as long as usual.",
        cause: "lubrication",
        fix: "The pump oil was milky. Changed it twice and dried the line.",
        hours: 2,
        parts: [["OIL-H46", 4]],
      },
    ],
  },
  detector: {
    category: "Metal detector",
    crew: [2],
    services: [
      {
        title: "Sensitivity check with test pieces",
        days: 14,
        lead: 4,
        minutes: 30,
        tasks: [
          "Pass the 1.5 mm iron test piece",
          "Pass the 2.0 mm non-iron test piece",
          "Pass the 2.5 mm stainless test piece",
          "Confirm that the reject arm works",
        ],
      },
    ],
    faults: [
      {
        title: "False rejects",
        description: "Good packs are being rejected every few minutes.",
        cause: "contamination",
        fix: "Cleaned the aperture and moved a loose cable away from the coil.",
        hours: 1.5,
      },
    ],
  },
  generator: {
    category: "Generator",
    crew: [1, 3],
    services: [
      {
        title: "Load test",
        days: 30,
        minutes: 60,
        tasks: [
          "Check coolant, oil and fuel levels",
          "Check battery voltage",
          "Run at half load for 30 minutes",
          "Record voltage, frequency and temperature",
        ],
      },
      {
        title: "Oil and filter service",
        days: 180,
        lead: 14,
        minutes: 180,
        tasks: [
          "Drain and refill the engine oil",
          "Replace the oil, fuel and air filters",
          "Check belts and hoses",
          "Drain water from the fuel tank",
        ],
        parts: [
          ["OIL-15W40", 14],
          ["FLT-GEN", 1],
        ],
      },
    ],
    faults: [
      {
        title: "Will not start",
        description: "The starter turns slowly during the test run.",
        cause: "electrical",
        fix: "Replaced the battery and cleaned the terminals.",
        hours: 3,
        parts: [["BAT-12V", 1]],
      },
    ],
  },
  pump: {
    category: "Pump",
    crew: [1, 3],
    services: [
      {
        title: "Seal and bearing check",
        days: 60,
        minutes: 60,
        tasks: ["Check the seal for drips", "Listen to the bearings under load", "Clean the intake strainer", "Record discharge pressure"],
      },
    ],
    faults: [
      {
        title: "Seal is leaking",
        description: "Water is spraying from behind the impeller housing.",
        cause: "wear",
        fix: "Replaced the mechanical seal.",
        hours: 4,
        parts: [["SEAL-PMP", 1]],
      },
      {
        title: "No flow",
        description: "The motor runs but there is no pressure.",
        cause: "contamination",
        fix: "Removed shells and plastic from the strainer and primed the pump.",
        hours: 2,
      },
    ],
  },
  boiler: {
    category: "Boiler",
    crew: [1, 3],
    services: [
      {
        title: "Safety valve and burner check",
        days: 30,
        minutes: 90,
        tasks: ["Test the low-water cut-out", "Lift-test the safety valve", "Clean the burner and check the flame", "Blow down and test the water"],
      },
    ],
    faults: [
      {
        title: "Burner locks out",
        description: "The burner tries twice and then shows a lockout.",
        cause: "contamination",
        fix: "Cleaned the flame sensor and nozzle.",
        hours: 2,
      },
      {
        title: "Gauge glass is dirty",
        description: "The water level is hard to read.",
        cause: "other",
        fix: "Cleaned the glass and replaced its gaskets.",
        hours: null,
      },
    ],
  },
  airCompressor: {
    category: "Air compressor",
    crew: [1, 3],
    services: [
      {
        title: "Filter and belt service",
        hours: 1000,
        lead: 7,
        minutes: 75,
        tasks: ["Lock out and release the pressure", "Replace the air filter", "Check belt tension", "Drain the tank", "Test the pressure switch"],
        parts: [["FLT-AIR", 1]],
      },
    ],
    faults: [
      {
        title: "Pressure drops under 5 bar",
        description: "The packing machines stop on low air pressure.",
        cause: "wear",
        fix: "Replaced the belts and fixed a leaking coupling.",
        hours: 2,
        parts: [["BLT-B52", 1]],
      },
    ],
  },
  forklift: {
    category: "Forklift",
    crew: [3],
    services: [
      {
        title: "Service A",
        hours: 250,
        lead: 5,
        minutes: 120,
        tasks: ["Change the engine oil", "Check mast chains and lubricate", "Test brakes, horn and lights", "Check tyre pressure and wheel nuts"],
        parts: [["OIL-15W40", 6]],
      },
    ],
    faults: [
      {
        title: "Mast is slow to lift",
        description: "It struggles with a full pallet.",
        cause: "lubrication",
        fix: "Topped up the hydraulic oil and lubricated the chains.",
        hours: 2,
        parts: [["OIL-H46", 5]],
      },
      {
        title: "Hit a rack, fork is bent",
        description: "The left fork is about 2 cm lower than the right.",
        cause: "operation",
        fix: "Straightened and load-tested the fork. The driver was briefed again.",
        hours: 9,
      },
    ],
  },
} satisfies Record<string, Kind>;

export interface Machine extends Omit<AssetInput, "areaId" | "category" | "notes"> {
  area: AreaName;
  kind: Kind;
  notes?: string;
  /** Average failures a year in this simulation. */
  failuresPerYear: number;
  /** Running hours a day, for machines with a meter. */
  hoursPerDay?: number;
  startHours?: number;
}

const machine = (
  code: string,
  name: string,
  kind: Kind,
  area: AreaName,
  criticality: Criticality,
  installedOn: string,
  failuresPerYear: number,
  extra: Partial<Machine> = {},
): Machine => ({
  code,
  name,
  kind,
  area,
  criticality,
  installedOn,
  failuresPerYear,
  status: "running",
  manufacturer: "",
  model: "",
  serialNo: "",
  hasMeter: extra.hoursPerDay !== undefined,
  ...extra,
});

export const machines: Machine[] = [
  machine("CMP-01", "Screw compressor 1", kinds.screwCompressor, "Engine room", "A", "2017-03-14", 3, {
    hoursPerDay: 19,
    startHours: 41_200,
    manufacturer: "Norvika",
    model: "NV-160",
    serialNo: "NV160-1703-118",
    notes: "Lead machine. Runs the low-temperature circuit.",
  }),
  machine("CMP-02", "Screw compressor 2", kinds.screwCompressor, "Engine room", "A", "2017-03-14", 5, {
    hoursPerDay: 17,
    startHours: 39_850,
    manufacturer: "Norvika",
    model: "NV-160",
    serialNo: "NV160-1703-119",
  }),
  machine("CMP-03", "Screw compressor 3", kinds.screwCompressor, "Engine room", "B", "2021-08-02", 1.5, {
    hoursPerDay: 8,
    startHours: 9_400,
    manufacturer: "Norvika",
    model: "NV-110",
    serialNo: "NV110-2107-042",
    notes: "Takes over at peak load.",
  }),
  machine("CND-01", "Evaporative condenser", kinds.condenser, "Engine room", "A", "2017-03-20", 3.5, { manufacturer: "Norvika", model: "EC-900" }),
  machine("ICE-01", "Flake ice machine 1", kinds.iceMachine, "Receiving", "B", "2018-06-11", 4, {
    hoursPerDay: 14,
    startHours: 27_600,
    manufacturer: "Kelvin Works",
    model: "FI-10",
  }),
  machine("ICE-02", "Flake ice machine 2", kinds.iceMachine, "Receiving", "B", "2019-10-01", 2.5, {
    hoursPerDay: 12,
    startHours: 21_100,
    manufacturer: "Kelvin Works",
    model: "FI-10",
  }),
  machine("ABF-01", "Air blast freezer", kinds.freezer, "Processing hall", "A", "2018-01-22", 4.5, { manufacturer: "Kelvin Works", model: "ABF-5T" }),
  machine("PLF-01", "Contact plate freezer", kinds.freezer, "Processing hall", "A", "2020-02-17", 2.5, {
    manufacturer: "Kelvin Works",
    model: "PF-2T",
  }),
  machine("CNV-01", "Sorting conveyor", kinds.conveyor, "Processing hall", "B", "2018-02-05", 5),
  machine("CNV-02", "Packing conveyor", kinds.conveyor, "Processing hall", "B", "2018-02-05", 9, {
    notes: "Washed down three times a day. Check the junction boxes for water.",
  }),
  machine("VAC-01", "Vacuum packing machine", kinds.packer, "Processing hall", "B", "2022-04-19", 4, { manufacturer: "Paxora", model: "VP-800" }),
  machine("MTD-01", "Metal detector", kinds.detector, "Processing hall", "A", "2022-04-19", 2, { manufacturer: "Paxora", model: "MD-300" }),
  machine("EVP-01", "Cold store evaporator 1", kinds.freezer, "Cold store", "A", "2017-04-03", 2, { manufacturer: "Kelvin Works", model: "EV-40" }),
  machine("EVP-02", "Cold store evaporator 2", kinds.freezer, "Cold store", "A", "2017-04-03", 1.5, { manufacturer: "Kelvin Works", model: "EV-40" }),
  machine("GEN-01", "Standby generator 500 kVA", kinds.generator, "Utilities", "A", "2017-02-27", 1, {
    status: "standby",
    manufacturer: "Voltara",
    model: "G-500",
  }),
  machine("PMP-01", "Seawater intake pump", kinds.pump, "Utilities", "B", "2019-05-13", 4),
  machine("PMP-02", "Wastewater pump", kinds.pump, "Utilities", "C", "2019-05-13", 3),
  machine("BLR-01", "Steam boiler", kinds.boiler, "Utilities", "B", "2018-09-10", 3),
  machine("AIR-01", "Air compressor", kinds.airCompressor, "Utilities", "B", "2020-11-02", 2.5, {
    hoursPerDay: 11,
    startHours: 18_700,
    manufacturer: "Voltara",
    model: "AC-22",
  }),
  machine("FLT-01", "Forklift 1", kinds.forklift, "Loading dock", "C", "2021-01-18", 3, {
    hoursPerDay: 5,
    startHours: 8_050,
    manufacturer: "Tagak",
    model: "2.5T",
  }),
  machine("FLT-02", "Forklift 2", kinds.forklift, "Loading dock", "C", "2023-07-04", 1.5, {
    hoursPerDay: 4,
    startHours: 3_300,
    manufacturer: "Tagak",
    model: "2.5T",
  }),
];
