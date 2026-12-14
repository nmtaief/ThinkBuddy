import catalogData from "./nctb_catalog.json";

export interface ChapterItem {
  number: number;
  title_bn: string;
  title_en: string;
  estimated_study_hours: number;
  is_hard: boolean;
}

export interface SubjectItem {
  slug: string;
  name_bn: string;
  name_en: string;
  class_level: number;
  group: string;
  total_chapters: number;
  base_difficulty: number;
  is_stem: boolean;
  recommended_min_weekly_minutes: number;
  chapters: ChapterItem[];
}

export const NCTB_CATALOG: SubjectItem[] = catalogData as SubjectItem[];

export function getSubjectsForClassAndGroup(
  classLevel: number,
  group: string = "general"
): SubjectItem[] {
  const effectiveClass = classLevel >= 9 ? 9 : classLevel;
  const targetGroup = classLevel >= 9 ? group.toLowerCase() : "general";

  let matches = NCTB_CATALOG.filter(
    (s) => s.class_level === effectiveClass && s.group === targetGroup
  );

  if (matches.length === 0 && classLevel >= 9) {
    // Fallback to science stream if not matched
    matches = NCTB_CATALOG.filter(
      (s) => s.class_level === 9 && s.group === "science"
    );
  }

  // If still empty (e.g. invalid class), fallback to class 8
  if (matches.length === 0) {
    matches = NCTB_CATALOG.filter(
      (s) => s.class_level === 8 && s.group === "general"
    );
  }

  return matches;
}
