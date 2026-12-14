import type { Tone } from "./ui";

export const COUNT_STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: "Counting", tone: "info" },
  submitted: { label: "Waiting for a director", tone: "warn" },
  approved: { label: "Approved", tone: "good" },
  rejected: { label: "Rejected", tone: "bad" },
};
