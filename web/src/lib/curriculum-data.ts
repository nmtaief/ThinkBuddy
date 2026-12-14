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

/**
 * Split combined Bangla/English subjects (1st+2nd papers in one entry) into
 * separate per-paper subjects so routines schedule them independently.
 */
export function splitCombinedBanglaEnglish(subjects: SubjectItem[]): SubjectItem[] {
  const out: SubjectItem[] = [];
  for (const s of subjects) {
    const isBangla = s.slug.includes("bangla");
    const isEnglish = s.slug.includes("english");
    if ((!isBangla && !isEnglish) || !s.chapters || s.chapters.length < 4) {
      out.push(s);
      continue;
    }
    const splitAt = s.slug.includes("c8_bangla")
      ? 9
      : s.slug.includes("c8_english")
        ? 7
        : Math.ceil(s.chapters.length / 2);
    const first = s.chapters.slice(0, splitAt);
    const second = s.chapters.slice(splitAt);
    if (first.length === 0 || second.length === 0) {
      out.push(s);
      continue;
    }
    const baseLabel = isBangla ? "বাংলা" : "English";
    const baseLabelEn = isBangla ? "Bangla" : "English";
    [first, second].forEach((chs, idx) => {
      const paper = idx + 1;
      out.push({
        ...s,
        slug: `${s.slug}_paper${paper}`,
        name_bn: `${baseLabel} ${paper === 1 ? "১ম" : "২য়"} পত্র`,
        name_en: `${baseLabelEn} ${paper === 1 ? "1st" : "2nd"} Paper`,
        total_chapters: chs.length,
        chapters: chs.map((c, j) => ({ ...c, number: j + 1 })),
      });
    });
  }
  return out;
}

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

  return splitCombinedBanglaEnglish(matches);
}
