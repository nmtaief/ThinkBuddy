export interface MasterySummaryItem {
  subject: string;
  chapter: string;
  score: number;
  state: "mastered" | "needs_practice" | "not_enough_data";
}

export function getLocalMasterySummary(): MasterySummaryItem[] {
  return [];
}
