import type { Role } from "@torsi/shared";

/** Sample accounts. The .example domain is reserved, so these addresses belong to nobody. */
export const DEMO_DOMAIN = "torsi.example";
export const DEMO_PASSWORD = "torsi-demo";

export const people: { key: string; name: string; role: Role }[] = [
  { key: "planner", name: "Tenri Abeng", role: "planner" },
  { key: "irfan", name: "Irfan Malik", role: "technician" },
  { key: "baso", name: "Baso Rahman", role: "technician" },
  { key: "sari", name: "Sari Wulandari", role: "technician" },
  { key: "yusuf", name: "Yusuf Tahir", role: "technician" },
  { key: "admin", name: "Nurul Hidayah", role: "admin" },
];
