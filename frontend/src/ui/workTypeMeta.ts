import type { AvatarAccessory, WorkType } from "../types/protocol";

export const AVATAR_COLORS: { id: string; label: string }[] = [
  { id: "#6366F1", label: "Indigo" },
  { id: "#059669", label: "Emerald" },
  { id: "#0EA5E9", label: "Sky" },
  { id: "#F59E0B", label: "Amber" },
  { id: "#EC4899", label: "Rose" },
  { id: "#8B5CF6", label: "Violet" },
];

export const AVATAR_ACCESSORIES: { id: AvatarAccessory; label: string }[] = [
  { id: "none", label: "ไม่มี" },
  { id: "glasses", label: "แว่นตา" },
  { id: "headphones", label: "หูฟัง Pro" },
  { id: "cap", label: "หมวกแก๊ป" },
  { id: "coffee", label: "แก้วกาแฟ" },
  { id: "crown", label: "มงกุฎทอง" },
  { id: "cat_ears", label: "หูแมว" },
  { id: "vr_headset", label: "แว่น VR" },
  { id: "wizard_hat", label: "หมวกพ่อมด" },
  { id: "halo", label: "วงแหวน Halo" },
  { id: "sunglasses", label: "แว่นกันแดด" },
  { id: "backpack", label: "กระเป๋าเป้" },
];

export const DEPARTMENTS: string[] = [
  "Engineering",
  "Design",
  "Product",
  "Marketing",
  "Operations",
  "General",
];

export const WORK_TYPE_OPTIONS: {
  id: WorkType;
  label: string;
  shortLabel: string;
  badgeClass: string;
}[] = [
  {
    id: "dev",
    label: "พัฒนา (Dev)",
    shortLabel: "Dev",
    badgeClass: "bg-indigo-500/20 border-indigo-400/40 text-indigo-200",
  },
  {
    id: "design",
    label: "ออกแบบ (Design)",
    shortLabel: "Design",
    badgeClass: "bg-pink-500/20 border-pink-400/40 text-pink-200",
  },
  {
    id: "meeting",
    label: "ประชุม (Meeting)",
    shortLabel: "Meeting",
    badgeClass: "bg-purple-500/20 border-purple-400/40 text-purple-200",
  },
  {
    id: "ops",
    label: "ประสานงาน (Ops)",
    shortLabel: "Ops",
    badgeClass: "bg-amber-500/20 border-amber-400/40 text-amber-200",
  },
  {
    id: "support",
    label: "ซัพพอร์ต (Support)",
    shortLabel: "Support",
    badgeClass: "bg-sky-500/20 border-sky-400/40 text-sky-200",
  },
  {
    id: "admin",
    label: "เอกสาร (Admin)",
    shortLabel: "Admin",
    badgeClass: "bg-emerald-500/20 border-emerald-400/40 text-emerald-200",
  },
  {
    id: "general",
    label: "ทั่วไป (General)",
    shortLabel: "General",
    badgeClass: "bg-slate-700/60 border-slate-500/50 text-slate-200",
  },
];

export function getWorkTypeMeta(workType?: string | null): {
  id: WorkType;
  label: string;
  shortLabel: string;
  badgeClass: string;
} {
  const normalized = (workType || "general").toLowerCase();
  return (
    WORK_TYPE_OPTIONS.find((w) => w.id === normalized) ??
    WORK_TYPE_OPTIONS[WORK_TYPE_OPTIONS.length - 1]
  );
}
