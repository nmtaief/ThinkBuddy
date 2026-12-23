export interface ChapterItem {
  number: number;
  title_bn: string;
  title_en?: string;
  estimated_hours?: number;
  estimated_study_hours?: number;
}

export interface SubjectItem {
  slug: string;
  name_bn: string;
  name_en: string;
  is_stem?: boolean;
  total_chapters?: number;
  chapters: ChapterItem[];
}

const DEFAULT_SUBJECTS: SubjectItem[] = [
  {
    slug: "math",
    name_bn: "সাধারণ গণিত",
    name_en: "General Math",
    chapters: [
      { number: 1, title_bn: "প্যাটার্ন ও সংখ্যা", estimated_hours: 3 },
      { number: 2, title_bn: "মুনাফা ও চক্রবৃদ্ধি মূলধন", estimated_hours: 4 },
      { number: 3, title_bn: "বীজগণিতীয় সূত্রাবলি", estimated_hours: 5 },
    ],
  },
  {
    slug: "science",
    name_bn: "সাধারণ বিজ্ঞান",
    name_en: "General Science",
    chapters: [
      { number: 1, title_bn: "প্রাণিজগতের শ্রেণিবিন্যাস", estimated_hours: 3 },
      { number: 2, title_bn: "জীবের বৃদ্ধি ও বংশগতি", estimated_hours: 3 },
    ],
  },
  {
    slug: "ict",
    name_bn: "তথ্য ও যোগাযোগ প্রযুক্তি",
    name_en: "ICT",
    chapters: [
      { number: 1, title_bn: "তথ্য ও যোগাযোগ প্রযুক্তির গুরুত্ব", estimated_hours: 2 },
    ],
  },
  {
    slug: "bangla",
    name_bn: "বাংলা",
    name_en: "Bangla",
    chapters: [
      { number: 1, title_bn: "অতিথির স্মৃতি ও ব্যাকরণ", estimated_hours: 3 },
    ],
  },
  {
    slug: "english",
    name_bn: "ইংরেজি",
    name_en: "English",
    chapters: [
      { number: 1, title_bn: "Grammar & Writing", estimated_hours: 3 },
    ],
  },
];

const HSC_SUBJECTS: Record<string, SubjectItem[]> = {
  science: [
    { slug: "bangla", name_bn: "বাংলা", name_en: "Bangla", chapters: [] },
    { slug: "english", name_bn: "ইংরেজি", name_en: "English", chapters: [] },
    { slug: "ict", name_bn: "তথ্য ও যোগাযোগ প্রযুক্তি", name_en: "ICT", is_stem: true, chapters: [] },
    { slug: "physics", name_bn: "পদার্থবিজ্ঞান", name_en: "Physics", is_stem: true, chapters: [] },
    { slug: "chemistry", name_bn: "রসায়ন", name_en: "Chemistry", is_stem: true, chapters: [] },
    { slug: "biology", name_bn: "জীববিজ্ঞান", name_en: "Biology", is_stem: true, chapters: [] },
    { slug: "higher_math", name_bn: "উচ্চতর গণিত", name_en: "Higher Math", is_stem: true, chapters: [] },
  ],
  commerce: [
    { slug: "bangla", name_bn: "বাংলা", name_en: "Bangla", chapters: [] },
    { slug: "english", name_bn: "ইংরেজি", name_en: "English", chapters: [] },
    { slug: "ict", name_bn: "তথ্য ও যোগাযোগ প্রযুক্তি", name_en: "ICT", chapters: [] },
    { slug: "accounting", name_bn: "হিসাববিজ্ঞান", name_en: "Accounting", chapters: [] },
    { slug: "finance", name_bn: "ফিন্যান্স, ব্যাংকিং ও বিমা", name_en: "Finance, Banking & Insurance", chapters: [] },
    { slug: "business_org", name_bn: "ব্যবসায় সংগঠন ও ব্যবস্থাপনা", name_en: "Business Organisation & Management", chapters: [] },
  ],
  arts: [
    { slug: "bangla", name_bn: "বাংলা", name_en: "Bangla", chapters: [] },
    { slug: "english", name_bn: "ইংরেজি", name_en: "English", chapters: [] },
    { slug: "ict", name_bn: "তথ্য ও যোগাযোগ প্রযুক্তি", name_en: "ICT", chapters: [] },
    { slug: "economics", name_bn: "অর্থনীতি", name_en: "Economics", chapters: [] },
    { slug: "civics", name_bn: "পৌরনীতি ও সুশাসন", name_en: "Civics & Good Governance", chapters: [] },
    { slug: "logic", name_bn: "যুক্তিবিদ্যা", name_en: "Logic", chapters: [] },
    { slug: "sociology", name_bn: "সমাজবিজ্ঞান", name_en: "Sociology", chapters: [] },
  ],
};

export function getSubjectsForClassAndGroup(classLevel: number, group?: string): SubjectItem[] {
  // Fallback only (backend is authoritative): HSC/admission must never
  // silently receive the identical SSC list.
  if (classLevel >= 11) {
    const g = (group || "").toLowerCase();
    const key = g === "science" ? "science"
      : g === "commerce" || g === "business_studies" || g === "business" ? "commerce"
      : g === "humanities" || g === "arts" ? "arts" : null;
    const base = key ? HSC_SUBJECTS[key]
      : [...HSC_SUBJECTS.science, ...HSC_SUBJECTS.commerce.slice(3), ...HSC_SUBJECTS.arts.slice(3)];
    if (classLevel === 13) {
      return [...base,
        { slug: "gk", name_bn: "সাধারণ জ্ঞান", name_en: "General Knowledge", chapters: [] },
        { slug: "aptitude", name_bn: "বিশ্লেষণী দক্ষতা", name_en: "Analytical Aptitude", chapters: [] }];
    }
    return base;
  }
  return DEFAULT_SUBJECTS;
}
