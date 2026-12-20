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

export function getSubjectsForClassAndGroup(_classLevel: number, _group?: string): SubjectItem[] {
  return DEFAULT_SUBJECTS;
}
